import { type ActorContext, ActorType } from "@wayline/common/identity";
import { paginateByCursor } from "@wayline/common/pagination";
import type { AuditEvent } from "../../audit/domain/audit-event";
import type { OrganizationAccessCache } from "../../shared/app/cache";
import type { OrganizationTransaction } from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import type {
  CreateOrganizationRequest,
  DeletedOrganizationResult,
  ListOrganizationsRequest,
  OrganizationPage,
  OrganizationResult,
  UpdateOrganizationRequest,
} from "../app/dto";
import type { ListOrganizationMembersRequest, OrganizationMemberPage } from "../app/invitation-dto";
import { organizationErrors } from "../domain/error";
import { resolveProfiles, type UserDirectory } from "../domain/user-directory";
import {
  buildOrganization,
  normalizeOrganizationUpdate,
  planOrganizationUpdate,
} from "../domain/organization";

export class OrganizationService {
  constructor(
    private readonly transaction: OrganizationTransaction,
    private readonly now: () => Date = () => new Date(),
    private readonly accessCache?: OrganizationAccessCache,
    private readonly userDirectory?: UserDirectory,
  ) {}

  async create(
    actor: ActorContext | null,
    request: CreateOrganizationRequest,
    requestId: string,
  ): Promise<OrganizationResult> {
    const user = requireActor(actor, ActorType.HubUser);
    const now = this.now();
    const { organization, membership } = buildOrganization(
      { organizationId: crypto.randomUUID(), membershipId: crypto.randomUUID() },
      user.id,
      request.name,
      now,
    );
    await this.transaction.run(async ({ organizations, audits }) => {
      await organizations.createOrganization(organization);
      await organizations.createMembership(membership);
      await audits.append(
        auditEvent(
          user,
          "organization.created",
          organization.id,
          organization.id,
          requestId,
          {
            name: { to: organization.name },
            status: { to: "active" },
          },
          now,
        ),
      );
    });
    return { organization, currentUserRole: "owner" };
  }

  async list(
    actor: ActorContext | null,
    request: ListOrganizationsRequest,
  ): Promise<OrganizationPage> {
    const authenticated = requireAuthenticatedActor(actor);
    validateOwnerFilter(request.ownerHubUserId);
    return await paginateByCursor({
      request,
      invalidInput: organizationErrors.invalidInput,
      load: (pageQuery) =>
        this.transaction.run(async ({ organizations }) => {
          const query = {
            ...pageQuery,
            ...(request.status ? { status: request.status } : {}),
            ...(request.ownerHubUserId ? { ownerHubUserId: request.ownerHubUserId } : {}),
          };
          return authenticated.type === ActorType.HubUser
            ? (await organizations.listForUser(authenticated.id, query)).map((item) => ({
                organization: item.organization,
                currentUserRole: item.role,
              }))
            : (await organizations.listAll(query)).map((organization) => ({ organization }));
        }),
      cursorOf: ({ organization }) => ({
        createdAt: organization.createdAt,
        id: organization.id,
      }),
    });
  }

  async get(actor: ActorContext | null, id: string): Promise<OrganizationResult> {
    const authenticated = requireAuthenticatedActor(actor);
    if (!isUuid(id)) throw organizationErrors.invalidInput;
    return await this.transaction.run(async ({ organizations }) => {
      const organization = await organizations.findById(id);
      if (!organization) throw organizationErrors.notFound;
      if (authenticated.type === ActorType.AdminUser) return { organization };
      const membership = await organizations.findMembership(id, authenticated.id);
      if (!membership) throw organizationErrors.notFound;
      return { organization, currentUserRole: membership.role };
    });
  }

  /** 成员列表对 owner 与 collaborator 一律可见：撤销邀请与判断重复加入都需要看到全量成员。 */
  async listMembers(
    actor: ActorContext | null,
    id: string,
    request: ListOrganizationMembersRequest,
  ): Promise<OrganizationMemberPage> {
    const authenticated = requireAuthenticatedActor(actor);
    if (!isUuid(id)) throw organizationErrors.invalidInput;
    const page = await paginateByCursor({
      request,
      invalidInput: organizationErrors.invalidInput,
      load: (pageQuery) =>
        this.transaction.run(async ({ organizations }) => {
          if (!(await organizations.findById(id))) throw organizationErrors.notFound;
          if (authenticated.type === ActorType.HubUser) {
            const membership = await organizations.findMembership(id, authenticated.id);
            if (!membership) throw organizationErrors.notFound;
          }
          return await organizations.listMembers(id, {
            ...pageQuery,
            ...(request.role ? { role: request.role } : {}),
          });
        }),
      cursorOf: (membership) => ({ createdAt: membership.createdAt, id: membership.id }),
    });
    const profiles = await resolveProfiles(
      this.userDirectory,
      page.items.map((membership) => membership.hubUserId),
      id,
    );
    return {
      ...page,
      items: page.items.map((membership) => ({
        membership,
        username: profiles.get(membership.hubUserId)?.username ?? null,
      })),
    };
  }

  async update(
    actor: ActorContext | null,
    id: string,
    request: UpdateOrganizationRequest,
    requestId: string,
  ): Promise<OrganizationResult> {
    const user = requireActor(actor, ActorType.HubUser);
    if (!isUuid(id)) throw organizationErrors.invalidInput;
    const normalized = normalizeOrganizationUpdate(request);
    return await this.transaction.run(async ({ organizations, audits }) => {
      const organization = await organizations.findById(id);
      if (!organization) throw organizationErrors.notFound;
      const membership = await organizations.findMembership(id, user.id);
      if (!membership) throw organizationErrors.notFound;
      if (membership.role !== "owner") throw organizationErrors.ownerRequired;
      const { patch, changes } = planOrganizationUpdate(organization, normalized);
      if (Object.keys(patch).length === 0) {
        return { organization, currentUserRole: membership.role };
      }
      const now = this.now();
      const updated = await organizations.update(id, patch, now);
      if (!updated) throw organizationErrors.notFound;
      await audits.append(
        auditEvent(user, "organization.updated", id, id, requestId, changes, now),
      );
      return { organization: updated, currentUserRole: membership.role };
    });
  }

  async softDelete(
    actor: ActorContext | null,
    id: string,
    requestId: string,
  ): Promise<DeletedOrganizationResult> {
    const admin = requireActor(actor, ActorType.AdminUser);
    if (!isUuid(id)) throw organizationErrors.invalidInput;
    const deleted = await this.transaction.run(async ({ organizations, audits }) => {
      const now = this.now();
      const result = await organizations.softDelete(id, now);
      if (!result) throw organizationErrors.notFound;
      if (result.changed) {
        await audits.append(
          auditEvent(
            admin,
            "organization.deleted",
            id,
            id,
            requestId,
            {
              is_deleted: { from: false, to: true },
            },
            now,
          ),
        );
      }
      return { id };
    });
    await this.accessCache?.invalidateOrganization(id);
    return deleted;
  }
}

function requireAuthenticatedActor(actor: ActorContext | null): ActorContext {
  if (!actor || !isUuid(actor.id)) throw organizationErrors.authenticationRequired;
  return actor;
}

function requireActor(actor: ActorContext | null, type: ActorType): ActorContext {
  const authenticated = requireAuthenticatedActor(actor);
  if (authenticated.type !== type) throw organizationErrors.actorForbidden;
  return authenticated;
}

function validateOwnerFilter(ownerHubUserId: string | undefined): void {
  if (ownerHubUserId && !isUuid(ownerHubUserId)) {
    throw organizationErrors.invalidInput;
  }
}

function auditEvent(
  actor: ActorContext,
  action: string,
  resourceId: string,
  organizationId: string | null,
  requestId: string,
  changes: Record<string, unknown>,
  createdAt: Date,
): AuditEvent {
  return {
    id: crypto.randomUUID(),
    actorType: actor.type,
    actorId: actor.id,
    action,
    resourceType: "organization",
    resourceId,
    organizationId,
    requestId,
    changes,
    createdAt,
  };
}
