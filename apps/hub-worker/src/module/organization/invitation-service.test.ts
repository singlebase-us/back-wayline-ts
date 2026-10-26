/* eslint-disable @typescript-eslint/unbound-method -- repository methods are Vitest mocks */
import { describe, expect, it, vi } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { mockPort, transactionWith } from "@wayline/testing";
import type { AuditRepository } from "../audit/domain/repository";
import type { OrganizationAccessCache } from "../shared/app/cache";
import type { InvitationRepositories } from "../shared/app/transaction";
import { organizationErrors } from "./domain/error";
import type { InvitationEmailSender } from "./domain/email-delivery";
import {
  hashInvitationToken,
  invitationActorQuotaLimit,
  invitationOrganizationQuotaLimit,
  invitationResendCooldownSeconds,
  invitationTtlSeconds,
  type OrganizationInvitation,
} from "./domain/invitation";
import type { Organization, OrganizationMembership } from "./domain/organization";
import type { InvitationRepository, OrganizationRepository } from "./domain/repository";
import type { HubUserProfile, UserDirectory } from "./domain/user-directory";
import { InvitationService } from "./service/invitation-service";

const now = new Date("2026-10-19T08:00:00.000Z");
const ownerId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const collaboratorId = "4a884748-8f72-4d84-956d-c792604a118a";
const strangerId = "5dfa8c82-bdcd-4ddf-a8ce-69b101b4c836";
const adminId = "e2e77051-e1ae-4733-a88c-326823c576d9";
const organizationId = "b7c808f9-7979-4cb5-ac33-79b21c5befdb";
const token = "0123456789abcdef0123456789abcdef";

describe("invitation service", () => {
  it.each([ownerId, collaboratorId])(
    "rejects self-invitations from member %s before any writes or delivery",
    async (actorId) => {
      const sender = mockPort<InvitationEmailSender>();
      const getEmail = vi.fn(async () => " Alex@Corp.com ");
      const { invitations, audits, service } = fixture(undefined, sender, {
        getEmail,
        lookup: async () => new Map(),
      });

      await expect(
        service.create(
          { type: ActorType.HubUser, id: actorId },
          organizationId,
          { email: "alex@corp.com" },
          "request-self",
        ),
      ).rejects.toBe(organizationErrors.invitationSelfForbidden);

      expect(getEmail).toHaveBeenCalledWith(actorId);
      expect(invitations.create).not.toHaveBeenCalled();
      expect(audits.append).not.toHaveBeenCalled();
      expect(sender.deliver).not.toHaveBeenCalled();
    },
  );

  it.each([ownerId, collaboratorId])(
    "rejects resending to the current member %s without revoking the old invitation",
    async (actorId) => {
      const sender = mockPort<InvitationEmailSender>();
      const getEmail = vi.fn(async () => "alex@corp.com");
      const { invitations, audits, service } = fixture(undefined, sender, {
        getEmail,
        lookup: async () => new Map(),
      });
      // 邀请只属于发起人：每个成员重发的都是自己发出的那条。
      const previous = invitation({ invitedBy: actorId, email: " Alex@Corp.com " });
      invitations.findById = async () => previous;

      await expect(
        service.resend(
          { type: ActorType.HubUser, id: actorId },
          organizationId,
          previous.id,
          "request-self",
        ),
      ).rejects.toBe(organizationErrors.invitationSelfForbidden);

      expect(getEmail).toHaveBeenCalledWith(actorId);
      expect(invitations.revoke).not.toHaveBeenCalled();
      expect(invitations.create).not.toHaveBeenCalled();
      expect(audits.append).not.toHaveBeenCalled();
      expect(sender.deliver).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["missing email", async () => null],
    ["empty email", async () => " "],
    [
      "directory failure",
      async () => {
        throw new Error("user service unavailable");
      },
    ],
  ])("blocks creation and resend on %s", async (_name, getEmail) => {
    const sender = mockPort<InvitationEmailSender>();
    const { invitations, audits, service } = fixture(undefined, sender, {
      getEmail,
      lookup: async () => new Map(),
    });
    const previous = invitation();
    invitations.findById = async () => previous;
    const actor = { type: ActorType.HubUser, id: ownerId };

    await expect(
      service.create(actor, organizationId, { email: "alex@corp.com" }, "req"),
    ).rejects.toBe(organizationErrors.invitationIdentityUnavailable);
    await expect(service.resend(actor, organizationId, previous.id, "req")).rejects.toBe(
      organizationErrors.invitationIdentityUnavailable,
    );

    expect(invitations.revoke).not.toHaveBeenCalled();
    expect(invitations.create).not.toHaveBeenCalled();
    expect(audits.append).not.toHaveBeenCalled();
    expect(sender.deliver).not.toHaveBeenCalled();
  });

  it("blocks creation and resend when the user directory is not configured", async () => {
    const { organizations, invitations, audits } = fixture();
    const previous = invitation();
    invitations.findById = async () => previous;
    const service = new InvitationService(transactionWith({ organizations, invitations, audits }));
    const actor = { type: ActorType.HubUser, id: ownerId };

    await expect(
      service.create(actor, organizationId, { email: "alex@corp.com" }, "req"),
    ).rejects.toBe(organizationErrors.invitationIdentityUnavailable);
    await expect(service.resend(actor, organizationId, previous.id, "req")).rejects.toBe(
      organizationErrors.invitationIdentityUnavailable,
    );
    expect(invitations.revoke).not.toHaveBeenCalled();
    expect(invitations.create).not.toHaveBeenCalled();
    expect(audits.append).not.toHaveBeenCalled();
  });

  it("issues a pending invitation, audits it and keeps it queued without a mailer", async () => {
    const { invitations, audits, service } = fixture();

    const created = await service.create(
      { type: ActorType.HubUser, id: ownerId },
      organizationId,
      { email: " Alex@Corp.com " },
      "request-1",
    );

    expect(created.invitation).toMatchObject({
      organizationId,
      email: "alex@corp.com",
      status: "pending",
      role: "collaborator",
      invitedBy: ownerId,
      deliveryStatus: "queued",
    });
    expect(created.inviteToken).toMatch(/^[0-9a-f]{32}$/u);
    expect(created.invitation.tokenHash).toBe(await hashInvitationToken(created.inviteToken));
    expect(invitations.create).toHaveBeenCalledWith(created.invitation);
    expect(invitations.recordDelivery).not.toHaveBeenCalled();
    expect(audits.append).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "organization_invitation.created",
        resourceType: "organization_invitation",
        resourceId: created.invitation.id,
        organizationId,
        requestId: "request-1",
      }),
    );
  });

  it("records delivery only when a mailer is wired in", async () => {
    const sender = mockPort<InvitationEmailSender>();
    sender.deliver = vi.fn(async () => "sent" as const);
    const { invitations, service } = fixture(undefined, sender);
    invitations.create = async () => undefined;

    await service.create(
      { type: ActorType.HubUser, id: ownerId },
      organizationId,
      { email: "alex@corp.com" },
      "request-1",
    );

    expect(sender.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationName: "Acme",
        recipientEmail: "alex@corp.com",
        invitedByName: null,
      }),
    );
    expect(invitations.recordDelivery).toHaveBeenCalledWith(
      expect.any(String),
      "sent",
      expect.any(Date),
      expect.any(Date),
    );
  });

  it("puts the inviter display name in the email when the directory resolves it", async () => {
    const sender = mockPort<InvitationEmailSender>();
    sender.deliver = vi.fn(async () => "sent" as const);
    const directory: UserDirectory = {
      getEmail: async () => "owner@corp.com",
      lookup: async (ids: readonly string[]): Promise<ReadonlyMap<string, HubUserProfile>> =>
        new Map(ids.map((id) => [id, { id, username: "ada.lovelace", avatarUri: null }])),
    };
    const { invitations, service } = fixture(undefined, sender, directory);
    invitations.create = async () => undefined;

    await service.create(
      { type: ActorType.HubUser, id: ownerId },
      organizationId,
      { email: "alex@corp.com" },
      "request-1",
    );

    expect(sender.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ invitedByName: "ada.lovelace" }),
    );
  });

  it("keeps the invitation usable when delivery reports failure", async () => {
    const sender = mockPort<InvitationEmailSender>();
    sender.deliver = vi.fn(async () => "failed" as const);
    const { invitations, service } = fixture(undefined, sender);
    invitations.create = async () => undefined;
    invitations.recordDelivery = async (id, result) =>
      invitation({ id, deliveryStatus: result, deliveryAttempts: 1, sentAt: null });

    const created = await service.create(
      { type: ActorType.HubUser, id: ownerId },
      organizationId,
      { email: "alex@corp.com" },
      "request-1",
    );

    expect(created.invitation.deliveryStatus).toBe("failed");
    expect(created.inviteToken).toHaveLength(32);
  });

  it("rejects a duplicate pending email and an over-quota inviter", async () => {
    const { invitations, service } = fixture();
    invitations.findPendingByEmail = async () => invitation();
    await expect(
      service.create(
        { type: ActorType.HubUser, id: ownerId },
        organizationId,
        { email: "alex@corp.com" },
        "request-1",
      ),
    ).rejects.toBe(organizationErrors.stateConflict);

    invitations.findPendingByEmail = async () => null;
    invitations.countCreatedSince = async (_id, _since, invitedBy) =>
      invitedBy === undefined ? invitationOrganizationQuotaLimit : 0;
    await expect(
      service.create(
        { type: ActorType.HubUser, id: ownerId },
        organizationId,
        { email: "alex@corp.com" },
        "request-1",
      ),
    ).rejects.toBe(organizationErrors.invitationQuotaExceeded);

    invitations.countCreatedSince = async (_id, _since, invitedBy) =>
      invitedBy === ownerId ? invitationActorQuotaLimit : 0;
    await expect(
      service.create(
        { type: ActorType.HubUser, id: ownerId },
        organizationId,
        { email: "alex@corp.com" },
        "request-1",
      ),
    ).rejects.toBe(organizationErrors.invitationQuotaExceeded);
  });

  it("limits invitation authoring to members and hides the organization from strangers", async () => {
    const { service } = fixture();
    await expect(
      service.create(
        { type: ActorType.HubUser, id: strangerId },
        organizationId,
        { email: "alex@corp.com" },
        "request-1",
      ),
    ).rejects.toBe(organizationErrors.notFound);
    await expect(
      service.create(
        { type: ActorType.AdminUser, id: adminId },
        organizationId,
        { email: "alex@corp.com" },
        "request-1",
      ),
    ).rejects.toBe(organizationErrors.actorForbidden);
    await expect(
      service.create(null, organizationId, { email: "alex@corp.com" }, "request-1"),
    ).rejects.toBe(organizationErrors.authenticationRequired);
  });

  it("lets a collaborator issue invitations and settles expired rows while listing", async () => {
    const { invitations, service } = fixture();
    const live = invitation({ id: "11111111-1111-4111-8111-111111111111" });
    const stale = invitation({
      id: "22222222-2222-4222-8222-222222222222",
      expiresAt: new Date(now.getTime() - 1000),
    });
    invitations.list = vi.fn(async () => [live, stale]);

    const page = await service.list(
      { type: ActorType.HubUser, id: collaboratorId },
      organizationId,
      { limit: 20 },
    );

    expect(page.items.map((item) => item.invitation.status)).toEqual(["pending", "expired"]);
    expect(invitations.markExpired).toHaveBeenCalledWith(stale.id, now);
    expect(invitations.list).toHaveBeenCalledWith(
      organizationId,
      expect.objectContaining({ limit: 21, invitedBy: collaboratorId }),
    );
  });

  it("lists only the invitations created by the current member", async () => {
    const { invitations, service } = fixture();
    invitations.list = vi.fn(async () => [invitation({ invitedBy: collaboratorId })]);

    const page = await service.list(
      { type: ActorType.HubUser, id: collaboratorId },
      organizationId,
      { limit: 20 },
    );

    expect(page.items).toHaveLength(1);
    expect(invitations.list).toHaveBeenCalledWith(
      organizationId,
      expect.objectContaining({ invitedBy: collaboratorId }),
    );
  });

  it("merges author and acceptee names into a single directory lookup per page", async () => {
    const lookup = vi.fn(
      async (ids: readonly string[]): Promise<ReadonlyMap<string, HubUserProfile>> =>
        new Map(ids.map((id) => [id, { id, username: `name-${id.slice(0, 4)}`, avatarUri: null }])),
    );
    const { invitations, service } = fixture(undefined, undefined, {
      lookup,
      getEmail: async () => "owner@corp.com",
    });
    const accepted = invitation({
      id: "66666666-6666-4666-8666-666666666666",
      invitedBy: collaboratorId,
      acceptedBy: strangerId,
      email: null,
      status: "accepted",
    });
    invitations.list = async () => [invitation({ invitedBy: collaboratorId }), accepted];

    const page = await service.list(
      { type: ActorType.HubUser, id: collaboratorId },
      organizationId,
      { limit: 20 },
    );

    expect(page.items[0]).toMatchObject({
      invitedByUsername: `name-${collaboratorId.slice(0, 4)}`,
    });
    expect(page.items[1]).toMatchObject({
      invitedByUsername: `name-${collaboratorId.slice(0, 4)}`,
      acceptedByUsername: `name-${strangerId.slice(0, 4)}`,
    });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([collaboratorId, strangerId]));
  });

  it("lists invitations anonymously when the directory is unavailable", async () => {
    const failing: UserDirectory = {
      getEmail: async () => null,
      lookup: async () => {
        throw new Error("user service down");
      },
    };
    const { invitations, service } = fixture(undefined, undefined, failing);
    invitations.list = async () => [invitation()];

    const page = await service.list({ type: ActorType.HubUser, id: ownerId }, organizationId, {
      limit: 20,
    });

    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ invitedByUsername: null, acceptedByUsername: null });
  });

  it("replaces a stale invitation on resend and keeps it inviter-scoped", async () => {
    const { invitations, audits, service } = fixture();
    const previous = invitation({
      id: "33333333-3333-4333-8333-333333333333",
      invitedBy: collaboratorId,
    });
    invitations.findById = async (id) => (id === previous.id ? previous : null);
    invitations.revoke = vi.fn(async () => ({ ...previous, status: "revoked" as const }));

    const created = await service.resend(
      { type: ActorType.HubUser, id: collaboratorId },
      organizationId,
      previous.id,
      "request-1",
    );

    expect(invitations.revoke).toHaveBeenCalledWith(previous.id, now);
    expect(created.invitation).toMatchObject({ status: "pending", invitedBy: collaboratorId });
    expect(created.invitation.id).not.toBe(previous.id);
    expect(created.invitation.tokenHash).toBe(await hashInvitationToken(created.inviteToken));
    expect(audits.append).toHaveBeenCalledWith(
      expect.objectContaining({ action: "organization_invitation.resent" }),
    );

    await expect(
      service.resend(
        { type: ActorType.HubUser, id: collaboratorId },
        organizationId,
        "44444444-4444-4444-8444-444444444444",
        "request-2",
      ),
    ).rejects.toBe(organizationErrors.notFound);
  });

  it("refuses to resend a foreign invitation or one still inside the cooldown", async () => {
    const { invitations, service } = fixture();
    const invitationId = "33333333-3333-4333-8333-333333333333";
    const resend = (hubUserId: string) =>
      service.resend(
        { type: ActorType.HubUser, id: hubUserId },
        organizationId,
        invitationId,
        "req",
      );

    invitations.findById = async () =>
      invitation({ invitedBy: collaboratorId, deliveryAttempts: 1, sentAt: now });
    await expect(resend(collaboratorId)).rejects.toBe(organizationErrors.invitationResendTooSoon);
    await expect(resend(strangerId)).rejects.toBe(organizationErrors.notFound);

    // 邀请对同组织的其他成员同样不可见：Owner 与 Collaborator 都只能收到 404。
    invitations.findById = async () => invitation({ invitedBy: ownerId });
    await expect(resend(collaboratorId)).rejects.toBe(organizationErrors.notFound);
    invitations.findById = async () => invitation({ invitedBy: collaboratorId });
    await expect(resend(ownerId)).rejects.toBe(organizationErrors.notFound);

    invitations.findById = async () =>
      invitation({
        invitedBy: collaboratorId,
        deliveryAttempts: 1,
        sentAt: new Date(now.getTime() - (invitationResendCooldownSeconds + 1) * 1000),
      });
    invitations.revoke = async () => invitation();
    const resent = await resend(collaboratorId);
    expect(resent.invitation).toMatchObject({ status: "pending", invitedBy: collaboratorId });
    expect(resent.inviteToken).toMatch(/^[0-9a-f]{32}$/u);
  });

  it("revokes once and reports a conflict on a second attempt", async () => {
    const { invitations, audits, service } = fixture();
    let revoked = false;
    invitations.findById = async () => invitation({ invitedBy: collaboratorId });
    invitations.revoke = async () => {
      if (revoked) return null;
      revoked = true;
      return invitation({ status: "revoked" });
    };

    await expect(
      service.revoke(
        { type: ActorType.HubUser, id: collaboratorId },
        organizationId,
        "33333333-3333-4333-8333-333333333333",
        "request-1",
      ),
    ).resolves.toEqual({
      id: "33333333-3333-4333-8333-333333333333",
      status: "revoked",
    });
    await expect(
      service.revoke(
        { type: ActorType.HubUser, id: collaboratorId },
        organizationId,
        "33333333-3333-4333-8333-333333333333",
        "request-2",
      ),
    ).rejects.toBe(organizationErrors.stateConflict);
    expect(audits.append).toHaveBeenCalledTimes(1);
  });

  it("hides another member's invitation from revoke", async () => {
    const { invitations, audits, service } = fixture();
    invitations.findById = async () => invitation({ invitedBy: ownerId });
    invitations.revoke = vi.fn(async () => invitation({ status: "revoked" }));

    await expect(
      service.revoke(
        { type: ActorType.HubUser, id: collaboratorId },
        organizationId,
        "33333333-3333-4333-8333-333333333333",
        "request-1",
      ),
    ).rejects.toBe(organizationErrors.notFound);
    expect(invitations.revoke).not.toHaveBeenCalled();
    expect(audits.append).not.toHaveBeenCalled();
  });

  it("previews without consuming and settles the expiry it reports", async () => {
    const { invitations, service } = fixture();
    invitations.findByTokenHash = async (tokenHash) =>
      tokenHash === (await hashInvitationToken(token)) ? invitation() : null;

    await expect(service.preview(token)).resolves.toEqual({
      organizationName: "Acme",
      status: "pending",
      expiresAt: new Date(now.getTime() + invitationTtlSeconds * 1000),
    });
    expect(invitations.accept).not.toHaveBeenCalled();
    expect(invitations.markOpened).toHaveBeenCalledWith(expect.any(String), now);

    invitations.findByTokenHash = async () =>
      invitation({ expiresAt: new Date(now.getTime() - 1000) });
    await expect(service.preview(token)).resolves.toMatchObject({ status: "expired" });
    expect(invitations.markExpired).toHaveBeenCalledWith(expect.any(String), now);

    invitations.findByTokenHash = async () => null;
    await expect(service.preview(token)).rejects.toBe(organizationErrors.notFound);
    await expect(service.preview("not-a-token")).rejects.toBe(organizationErrors.invalidInput);
  });

  it("accepts a live invitation into a collaborator membership and drops the cached access", async () => {
    const accessCache = mockPort<OrganizationAccessCache>();
    const { invitations, organizations, audits, service } = fixture(accessCache);
    const live = invitation();
    let current = live;
    invitations.findByTokenHash = async () => current;
    invitations.accept = vi.fn(
      async (_id: string, patch: Parameters<InvitationRepository["accept"]>[1]) => {
        if (current.status !== "pending") return null;
        current = { ...current, ...patch };
        return current;
      },
    );

    const result = await service.accept(
      { type: ActorType.HubUser, id: strangerId },
      token,
      "request-1",
    );

    expect(result).toMatchObject({
      organizationId,
      organizationName: "Acme",
      membership: { hubUserId: strangerId, role: "collaborator" },
    });
    expect(invitations.accept).toHaveBeenCalledWith(
      live.id,
      expect.objectContaining({ status: "accepted", acceptedBy: strangerId, email: null }),
    );
    expect(organizations.createMembership).toHaveBeenCalledWith(result.membership);
    expect(accessCache.invalidateOrganization).toHaveBeenCalledWith(organizationId);
    expect(audits.append).toHaveBeenCalledWith(
      expect.objectContaining({ action: "organization_invitation.accepted" }),
    );
  });

  it("refuses acceptance for an existing member and for a consumed invitation", async () => {
    const accessCache = mockPort<OrganizationAccessCache>();
    const { invitations, organizations, service } = fixture(accessCache);
    let current = invitation();
    invitations.findByTokenHash = async () => current;
    invitations.accept = async (_id, patch) => {
      if (current.status !== "pending") return null;
      current = { ...current, ...patch };
      return current;
    };
    organizations.findMembership = async (_id, memberId) =>
      memberId === collaboratorId ? membership(collaboratorId, "collaborator") : null;

    await expect(
      service.accept({ type: ActorType.HubUser, id: collaboratorId }, token, "request-1"),
    ).rejects.toBe(organizationErrors.invitationAlreadyMember);
    expect(invitations.revoke).toHaveBeenCalledWith(current.id, now);
    expect(accessCache.invalidateOrganization).not.toHaveBeenCalled();

    organizations.findMembership = async () => null;
    await service.accept({ type: ActorType.HubUser, id: strangerId }, token, "request-2");
    await expect(
      service.accept({ type: ActorType.HubUser, id: ownerId }, token, "request-3"),
    ).rejects.toBe(organizationErrors.invitationNotAcceptable);
  });

  it("hides invitations of archived organizations from the accept path", async () => {
    const { organizations, service } = fixture();
    organizations.findById = async () => organization("archived");
    await expect(
      service.accept({ type: ActorType.HubUser, id: strangerId }, token, "request-1"),
    ).rejects.toBe(organizationErrors.notFound);
  });
});

function fixture(
  accessCache?: OrganizationAccessCache,
  emailSender?: InvitationEmailSender,
  userDirectory?: UserDirectory,
) {
  const organizations = mockPort<OrganizationRepository>();
  const invitations = mockPort<InvitationRepository>();
  const audits = mockPort<AuditRepository>();
  organizations.findById = async () => organization();
  organizations.findMembership = async (_organizationId, memberId) =>
    memberId === ownerId
      ? membership(ownerId, "owner")
      : memberId === collaboratorId
        ? membership(collaboratorId, "collaborator")
        : null;
  invitations.findByTokenHash = async () => invitation();
  invitations.findPendingByEmail = async () => null;
  invitations.countCreatedSince = async () => 0;
  const directory = userDirectory ?? {
    getEmail: async () => "owner@corp.com",
    lookup: async () => new Map<string, HubUserProfile>(),
  };
  const transaction = transactionWith<InvitationRepositories>({
    organizations,
    invitations,
    audits,
  });
  return {
    organizations,
    invitations,
    audits,
    accessCache,
    service: new InvitationService(transaction, () => now, accessCache, emailSender, directory),
  };
}

function organization(status: Organization["status"] = "active"): Organization {
  return {
    id: organizationId,
    ownerHubUserId: ownerId,
    name: "Acme",
    status,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

function membership(
  hubUserId: string,
  role: OrganizationMembership["role"],
): OrganizationMembership {
  return {
    id: crypto.randomUUID(),
    organizationId,
    hubUserId,
    role,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

function invitation(overrides: Partial<OrganizationInvitation> = {}): OrganizationInvitation {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    organizationId,
    role: "collaborator",
    email: "alex@corp.com",
    tokenHash: "a".repeat(64),
    status: "pending",
    invitedBy: ownerId,
    expiresAt: new Date(now.getTime() + invitationTtlSeconds * 1000),
    deliveryStatus: "queued",
    deliveryAttempts: 0,
    sentAt: null,
    firstOpenedAt: null,
    acceptedBy: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
