import { type ActorContext, ActorType } from "@wayline/common/identity";
import { paginateByCursor } from "@wayline/common/pagination";
import type { AuditEvent } from "../../audit/domain/audit-event";
import type { OrganizationAccessCache } from "../../shared/app/cache";
import type { InvitationRepositories, InvitationTransaction } from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import type {
  CreateOrganizationInvitationRequest,
  CreatedInvitationResult,
  InvitationAcceptanceResult,
  InvitationPage,
  InvitationPreviewResult,
  ListOrganizationInvitationsRequest,
  OrganizationInvitationListItem,
  RevokedInvitationResult,
} from "../app/invitation-dto";
import type { InvitationEmailSender } from "../domain/email-delivery";
import { organizationErrors } from "../domain/error";
import { resolveProfiles, type UserDirectory } from "../domain/user-directory";
import {
  buildInvitation,
  canResendInvitation,
  effectiveInvitationStatus,
  generateInvitationToken,
  hashInvitationToken,
  invitationQuotaWindowSeconds,
  invitationActorQuotaLimit,
  invitationOrganizationQuotaLimit,
  normalizeInvitationEmail,
  planInvitationAccept,
  type OrganizationInvitation,
} from "../domain/invitation";
import type { Organization, OrganizationMembership } from "../domain/organization";
import type { InvitationRepository, OrganizationRepository } from "../domain/repository";

export class InvitationService {
  constructor(
    private readonly transaction: InvitationTransaction,
    private readonly now: () => Date = () => new Date(),
    private readonly accessCache?: OrganizationAccessCache,
    private readonly emailSender?: InvitationEmailSender,
    private readonly userDirectory?: UserDirectory,
  ) {}

  async create(
    actor: ActorContext | null,
    organizationId: string,
    request: CreateOrganizationInvitationRequest,
    requestId: string,
  ): Promise<CreatedInvitationResult> {
    const user = requireActor(actor);
    if (!isUuid(organizationId)) throw organizationErrors.invalidInput;
    const email = normalizeInvitationEmail(request.email);
    const inviterEmail = await this.readInviterEmail(user.id);
    const now = this.now();
    const token = generateInvitationToken();
    const tokenHash = await hashInvitationToken(token);

    const created = await this.transaction.run(async (repositories) => {
      const { organization } = await requireInvitationAuthor(repositories, organizationId, user);
      assertInvitationRecipient(email, inviterEmail);
      await assertQuotaAvailable(repositories.invitations, organizationId, user.id, now);
      if (await repositories.invitations.findPendingByEmail(organizationId, email)) {
        throw organizationErrors.stateConflict;
      }

      const invitation = buildInvitation(
        {
          invitationId: crypto.randomUUID(),
          organizationId,
          email,
          tokenHash,
          invitedBy: user.id,
        },
        now,
      );
      await repositories.invitations.create(invitation);
      await repositories.audits.append(
        invitationAudit(user, "organization_invitation.created", invitation, requestId, {
          email: { to: invitation.email },
          expires_at: { to: invitation.expiresAt.toISOString() },
        }),
      );
      return { invitation, organizationName: organization.name };
    });

    const delivered = await this.deliver(created.invitation, created.organizationName, token);
    return { invitation: delivered ?? created.invitation, inviteToken: token };
  }

  async list(
    actor: ActorContext | null,
    organizationId: string,
    request: ListOrganizationInvitationsRequest,
  ): Promise<InvitationPage> {
    const user = requireActor(actor);
    if (!isUuid(organizationId)) throw organizationErrors.invalidInput;
    const now = this.now();
    const page = await paginateByCursor({
      request,
      invalidInput: organizationErrors.invalidInput,
      load: (pageQuery) =>
        this.transaction.run(async (repositories) => {
          await requireMembership(repositories.organizations, organizationId, user.id);
          // 邀请只属于发起人：同组织的其他成员看不到、也无法操作别人发出的邀请。
          const invitations = await repositories.invitations.list(organizationId, {
            ...pageQuery,
            invitedBy: user.id,
            ...(request.status ? { status: request.status } : {}),
          });
          return await settleExpiries(repositories.invitations, invitations, now);
        }),
      cursorOf: (invitation) => ({ createdAt: invitation.createdAt, id: invitation.id }),
    });
    return {
      ...page,
      items: await this.withNames(page.items, organizationId),
    };
  }

  /** 整页创建者与接受者的名字合并成一次跨服务查询。 */
  private async withNames(
    invitations: OrganizationInvitation[],
    organizationId: string,
  ): Promise<OrganizationInvitationListItem[]> {
    const profiles = await resolveProfiles(
      this.userDirectory,
      invitations.flatMap((invitation) =>
        invitation.acceptedBy
          ? [invitation.invitedBy, invitation.acceptedBy]
          : [invitation.invitedBy],
      ),
      organizationId,
    );
    return invitations.map((invitation) => ({
      invitation,
      invitedByUsername: profiles.get(invitation.invitedBy)?.username ?? null,
      acceptedByUsername: invitation.acceptedBy
        ? (profiles.get(invitation.acceptedBy)?.username ?? null)
        : null,
    }));
  }

  async resend(
    actor: ActorContext | null,
    organizationId: string,
    invitationId: string,
    requestId: string,
  ): Promise<CreatedInvitationResult> {
    const user = requireActor(actor);
    if (!isUuid(organizationId) || !isUuid(invitationId)) throw organizationErrors.invalidInput;
    const inviterEmail = await this.readInviterEmail(user.id);
    const now = this.now();
    const token = generateInvitationToken();
    const tokenHash = await hashInvitationToken(token);

    const result = await this.transaction.run(async (repositories) => {
      const { organization } = await requireInvitationAuthor(repositories, organizationId, user);
      const previous = await requireOwnInvitation(
        repositories.invitations,
        organizationId,
        invitationId,
        user.id,
      );
      if (!canResendInvitation(previous, now)) throw organizationErrors.invitationResendTooSoon;
      await assertQuotaAvailable(repositories.invitations, organizationId, user.id, now);
      const email = previous.email;
      if (!email) throw organizationErrors.invitationNotAcceptable;
      assertInvitationRecipient(email, inviterEmail);

      const revoked = await repositories.invitations.revoke(invitationId, now);
      if (!revoked) throw organizationErrors.invitationNotAcceptable;
      // 撤销之后才查重：被重发的这一行已不再 pending，剩下的同邮箱 pending 才是真冲突。
      if (await repositories.invitations.findPendingByEmail(organizationId, email)) {
        throw organizationErrors.stateConflict;
      }
      const replacement = buildInvitation(
        {
          invitationId: crypto.randomUUID(),
          organizationId,
          email,
          tokenHash,
          invitedBy: user.id,
        },
        now,
      );
      await repositories.invitations.create(replacement);
      await repositories.audits.append(
        invitationAudit(user, "organization_invitation.resent", replacement, requestId, {
          replaced_invitation_id: { from: invitationId, to: replacement.id },
          expires_at: { to: replacement.expiresAt.toISOString() },
        }),
      );
      return { invitation: replacement, organizationName: organization.name, email };
    });

    const delivered = await this.deliver(result.invitation, result.organizationName, token);
    return { invitation: delivered ?? result.invitation, inviteToken: token };
  }

  async revoke(
    actor: ActorContext | null,
    organizationId: string,
    invitationId: string,
    requestId: string,
  ): Promise<RevokedInvitationResult> {
    const user = requireActor(actor);
    if (!isUuid(organizationId) || !isUuid(invitationId)) throw organizationErrors.invalidInput;
    return await this.transaction.run(async (repositories) => {
      await requireMembership(repositories.organizations, organizationId, user.id);
      const invitation = await requireOwnInvitation(
        repositories.invitations,
        organizationId,
        invitationId,
        user.id,
      );
      const revoked = await repositories.invitations.revoke(invitationId, this.now());
      if (!revoked) throw organizationErrors.stateConflict;
      await repositories.audits.append(
        invitationAudit(user, "organization_invitation.revoked", revoked, requestId, {
          status: { from: invitation.status, to: revoked.status },
        }),
      );
      return { id: revoked.id, status: revoked.status };
    });
  }

  async preview(token: string): Promise<InvitationPreviewResult> {
    const invitation = await this.findByToken(token);
    if (!invitation) throw organizationErrors.notFound;
    const now = this.now();
    const status = effectiveInvitationStatus(invitation, now);
    const organization = await this.transaction.run(async (repositories) => {
      if (status === "expired") await repositories.invitations.markExpired(invitation.id, now);
      else await repositories.invitations.markOpened(invitation.id, now);
      const found = await repositories.organizations.findById(invitation.organizationId);
      if (!found) throw organizationErrors.notFound;
      return found;
    });
    if (organization.status !== "active") throw organizationErrors.notFound;
    return {
      organizationName: organization.name,
      status,
      expiresAt: invitation.expiresAt,
    };
  }

  async accept(
    actor: ActorContext | null,
    token: string,
    requestId: string,
  ): Promise<InvitationAcceptanceResult> {
    const user = requireActor(actor);
    const invitation = await this.findByToken(token);
    if (!invitation) throw organizationErrors.notFound;

    const existingMembership = await this.transaction.run(async ({ organizations }) =>
      organizations.findMembership(invitation.organizationId, user.id),
    );
    if (existingMembership) {
      // 作废必须在主事务之外提交：同一个事务里 throw 会把撤销一起回滚。
      await this.transaction.run(async ({ invitations }) =>
        invitations.revoke(invitation.id, this.now()),
      );
      throw organizationErrors.invitationAlreadyMember;
    }

    const result = await this.transaction.run(async (repositories) => {
      const organization = await repositories.organizations.findById(invitation.organizationId);
      if (!organization || organization.status !== "active") throw organizationErrors.notFound;
      const plan = planInvitationAccept(invitation, user.id, this.now());
      // 并发双点击的兜底：真正的守卫是 membership 上的部分唯一索引。
      if (await repositories.organizations.findMembership(invitation.organizationId, user.id)) {
        throw organizationErrors.invitationAlreadyMember;
      }
      const accepted = await repositories.invitations.accept(invitation.id, plan.patch);
      if (!accepted) throw organizationErrors.invitationNotAcceptable;
      await repositories.organizations.createMembership(plan.membership);
      await repositories.audits.append(
        invitationAudit(user, "organization_invitation.accepted", accepted, requestId, {
          hub_user_id: { to: user.id },
          role: { to: plan.membership.role },
        }),
      );
      return { organization, membership: plan.membership, invitation: accepted };
    });

    await this.accessCache?.invalidateOrganization(result.organization.id);
    return {
      organizationId: result.organization.id,
      organizationName: result.organization.name,
      membership: result.membership,
    };
  }

  private async readInviterEmail(hubUserId: string): Promise<string | null> {
    try {
      return (await this.userDirectory?.getEmail(hubUserId)) ?? null;
    } catch {
      return null;
    }
  }

  private async findByToken(token: string): Promise<OrganizationInvitation | null> {
    if (!isInvitationToken(token)) throw organizationErrors.invalidInput;
    const tokenHash = await hashInvitationToken(token);
    return await this.transaction.run(async ({ invitations }) =>
      invitations.findByTokenHash(tokenHash),
    );
  }

  private async deliver(
    invitation: OrganizationInvitation,
    organizationName: string,
    token: string,
  ): Promise<OrganizationInvitation | null> {
    if (!this.emailSender || !invitation.email) return null;
    const profiles = await resolveProfiles(
      this.userDirectory,
      [invitation.invitedBy],
      invitation.organizationId,
    );
    const result = await this.emailSender.deliver({
      organizationName,
      recipientEmail: invitation.email,
      invitedByName: profiles.get(invitation.invitedBy)?.username ?? null,
      token,
      expiresAt: invitation.expiresAt,
    });
    const now = this.now();
    return await this.transaction.run(async ({ invitations }) =>
      invitations.recordDelivery(invitation.id, result, result === "sent" ? now : null, now),
    );
  }
}

function assertInvitationRecipient(email: string, inviterEmail: string | null): void {
  if (!inviterEmail?.trim()) throw organizationErrors.invitationIdentityUnavailable;
  if (email.trim().toLowerCase() === inviterEmail.trim().toLowerCase()) {
    throw organizationErrors.invitationSelfForbidden;
  }
}

async function requireInvitationAuthor(
  repositories: InvitationRepositories,
  organizationId: string,
  user: ActorContext,
): Promise<{ organization: Organization; membership: OrganizationMembership }> {
  const organization = await repositories.organizations.findById(organizationId);
  if (!organization) throw organizationErrors.notFound;
  if (organization.status !== "active") throw organizationErrors.stateConflict;
  const membership = await requireMembership(repositories.organizations, organizationId, user.id);
  return { organization, membership };
}

/** 邀请具有发起人排他性：他人发出的邀请一律按不存在处理，避免泄露其存在。 */
async function requireOwnInvitation(
  invitations: InvitationRepository,
  organizationId: string,
  invitationId: string,
  hubUserId: string,
): Promise<OrganizationInvitation> {
  const invitation = await invitations.findById(invitationId);
  if (
    !invitation ||
    invitation.organizationId !== organizationId ||
    invitation.invitedBy !== hubUserId
  ) {
    throw organizationErrors.notFound;
  }
  return invitation;
}

async function requireMembership(
  organizations: OrganizationRepository,
  organizationId: string,
  hubUserId: string,
): Promise<OrganizationMembership> {
  const membership = await organizations.findMembership(organizationId, hubUserId);
  if (!membership) throw organizationErrors.notFound;
  return membership;
}

async function assertQuotaAvailable(
  invitations: InvitationRepository,
  organizationId: string,
  invitedBy: string,
  now: Date,
): Promise<void> {
  const since = new Date(now.getTime() - invitationQuotaWindowSeconds * 1000);
  const [organizationTotal, actorTotal] = await Promise.all([
    invitations.countCreatedSince(organizationId, since),
    invitations.countCreatedSince(organizationId, since, invitedBy),
  ]);
  if (organizationTotal >= invitationOrganizationQuotaLimit) {
    throw organizationErrors.invitationQuotaExceeded;
  }
  if (actorTotal >= invitationActorQuotaLimit) throw organizationErrors.invitationQuotaExceeded;
}

/** 惰性翻过期：没有定时任务，读取路径负责把已到期的 pending 落成 expired。 */
async function settleExpiries(
  invitations: InvitationRepository,
  rows: OrganizationInvitation[],
  now: Date,
): Promise<OrganizationInvitation[]> {
  return await Promise.all(
    rows.map(async (row) => {
      const status = effectiveInvitationStatus(row, now);
      if (status === row.status) return row;
      await invitations.markExpired(row.id, now);
      return { ...row, status };
    }),
  );
}

function requireActor(actor: ActorContext | null): ActorContext {
  if (!actor || !isUuid(actor.id)) throw organizationErrors.authenticationRequired;
  if (actor.type !== ActorType.HubUser) throw organizationErrors.actorForbidden;
  return actor;
}

function isInvitationToken(token: string): boolean {
  return /^[0-9a-f]{32,64}$/iu.test(token);
}

function invitationAudit(
  actor: ActorContext,
  action: string,
  invitation: OrganizationInvitation,
  requestId: string,
  changes: Record<string, unknown>,
): AuditEvent {
  return {
    id: crypto.randomUUID(),
    actorType: actor.type,
    actorId: actor.id,
    action,
    resourceType: "organization_invitation",
    resourceId: invitation.id,
    organizationId: invitation.organizationId,
    requestId,
    changes,
    createdAt: invitation.updatedAt,
  };
}
