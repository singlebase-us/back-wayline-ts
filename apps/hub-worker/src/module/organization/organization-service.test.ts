/* eslint-disable @typescript-eslint/unbound-method -- repository methods are Vitest mocks */
import { describe, expect, it, vi } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { mockPort, transactionWith } from "@wayline/testing";
import type { AuditRepository } from "../audit/domain/repository";
import type { OrganizationAccessCache } from "../shared/app/cache";
import type { OrganizationRepositories } from "../shared/app/transaction";
import { organizationErrors } from "./domain/error";
import type { Organization, OrganizationMembership } from "./domain/organization";
import type { OrganizationMemberListQuery, OrganizationRepository } from "./domain/repository";
import type { HubUserProfile, UserDirectory } from "./domain/user-directory";
import { OrganizationService } from "./service/organization-service";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const otherUserId = "4a884748-8f72-4d84-956d-c792604a118a";
const adminId = "e2e77051-e1ae-4733-a88c-326823c576d9";
const organizationId = "b7c808f9-7979-4cb5-ac33-79b21c5befdb";
const fixedNow = new Date("2026-10-19T08:00:00.000Z");

describe("organization service", () => {
  it("creates an organization, owner membership and audit event atomically", async () => {
    const { audits, organizations, service } = fixture();

    const result = await service.create(
      { type: ActorType.HubUser, id: userId },
      { name: " Acme " },
      "request-1",
    );

    expect(result).toMatchObject({
      organization: { ownerHubUserId: userId, name: "Acme", status: "active" },
      currentUserRole: "owner",
    });
    expect(organizations.createOrganization).toHaveBeenCalledWith(result.organization);
    expect(organizations.createMembership).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: result.organization.id,
        hubUserId: userId,
        role: "owner",
      }),
    );
    expect(audits.append).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: "user",
        actorId: userId,
        action: "organization.created",
        requestId: "request-1",
        createdAt: fixedNow,
      }),
    );
  });

  it("applies membership scope to users and full scope to admins", async () => {
    const { organizations, service } = fixture();
    organizations.listForUser = async () => [
      { organization: organization(organizationId, userId, "First"), role: "owner" },
    ];
    organizations.listAll = async () => [
      organization(organizationId, userId, "First"),
      organization("3990d1a7-2448-4f13-9d7d-ab27e65255ba", otherUserId, "Second"),
    ];

    const userPage = await service.list({ type: ActorType.HubUser, id: userId }, { limit: 20 });
    const adminPage = await service.list({ type: ActorType.AdminUser, id: adminId }, { limit: 20 });

    expect(userPage.items.map((item) => item.organization.name)).toEqual(["First"]);
    expect(adminPage.items.map((item) => item.organization.name).sort()).toEqual([
      "First",
      "Second",
    ]);
    expect(adminPage.items.every((item) => item.currentUserRole === undefined)).toBe(true);
  });

  it("allows only the owner to modify and hides organizations from non-members", async () => {
    const { organizations, service } = fixture();
    organizations.findById = async () => organization();
    organizations.findMembership = async (_organizationId, memberId) =>
      memberId === userId
        ? membership(userId, "owner")
        : memberId === otherUserId
          ? membership(otherUserId, "collaborator")
          : null;
    organizations.update = async (_id, patch) => ({ ...organization(), ...patch });

    await expect(
      service.update(
        { type: ActorType.HubUser, id: otherUserId },
        organizationId,
        { name: "Forbidden" },
        "request-1",
      ),
    ).rejects.toBe(organizationErrors.ownerRequired);
    await expect(
      service.get(
        { type: ActorType.HubUser, id: "5dfa8c82-bdcd-4ddf-a8ce-69b101b4c836" },
        organizationId,
      ),
    ).rejects.toBe(organizationErrors.notFound);

    const updated = await service.update(
      { type: ActorType.HubUser, id: userId },
      organizationId,
      { name: " Renamed ", status: "suspended" },
      "request-2",
    );
    expect(updated.organization).toMatchObject({ name: "Renamed", status: "suspended" });
  });

  it("treats archived as terminal", async () => {
    const { organizations, service } = fixture();
    let current = organization();
    organizations.findById = async () => current;
    organizations.findMembership = async () => membership(userId, "owner");
    organizations.update = async (_id, patch) => {
      current = { ...current, ...patch };
      return current;
    };

    await service.update(
      { type: ActorType.HubUser, id: userId },
      organizationId,
      { status: "archived" },
      "request-1",
    );

    await expect(
      service.update(
        { type: ActorType.HubUser, id: userId },
        organizationId,
        { name: "Too late" },
        "request-2",
      ),
    ).rejects.toBe(organizationErrors.stateConflict);
  });

  it("soft-deletes idempotently, retains memberships and writes one audit event", async () => {
    const { audits, organizations, service } = fixture();
    let deleteCalls = 0;
    organizations.softDelete = async () => ({
      organization: { ...organization(), isDeleted: true },
      changed: (deleteCalls += 1) === 1,
    });

    await service.softDelete(
      { type: ActorType.AdminUser, id: adminId },
      organizationId,
      "request-1",
    );
    await service.softDelete(
      { type: ActorType.AdminUser, id: adminId },
      organizationId,
      "request-2",
    );

    expect(audits.append).toHaveBeenCalledTimes(1);
    expect(audits.append).toHaveBeenCalledWith(
      expect.objectContaining({ action: "organization.deleted" }),
    );
    organizations.findById = async () => null;
    organizations.listForUser = async () => [];
    await expect(
      service.get({ type: ActorType.AdminUser, id: adminId }, organizationId),
    ).rejects.toBe(organizationErrors.notFound);
    await expect(
      service.list({ type: ActorType.HubUser, id: userId }, { limit: 20 }),
    ).resolves.toMatchObject({ items: [] });
  });

  it("lists members for the owner and collaborators alike, and for admins", async () => {
    const { organizations, service } = fixture();
    organizations.findById = async () => organization();
    organizations.findMembership = async (_organizationId, memberId) =>
      membership(memberId, "owner");
    const rows = [membership(userId, "owner"), membership(otherUserId, "collaborator")];
    organizations.listMembers = vi.fn(
      async (_organizationId: string, query: OrganizationMemberListQuery) =>
        rows.filter((row) => query.role === undefined || row.role === query.role),
    );

    const ownerPage = await service.listMembers(
      { type: ActorType.HubUser, id: userId },
      organizationId,
      { limit: 20 },
    );
    const collaboratorPage = await service.listMembers(
      { type: ActorType.HubUser, id: otherUserId },
      organizationId,
      { limit: 20, role: "collaborator" },
    );
    const adminPage = await service.listMembers(
      { type: ActorType.AdminUser, id: adminId },
      organizationId,
      { limit: 20 },
    );

    expect(ownerPage.items.map((item) => item.membership.role)).toEqual(["owner", "collaborator"]);
    expect(collaboratorPage.items.map((item) => item.membership.hubUserId)).toEqual([otherUserId]);
    expect(adminPage.items).toHaveLength(2);
    expect(organizations.listMembers).toHaveBeenCalledWith(
      organizationId,
      expect.objectContaining({ role: "collaborator" }),
    );

    organizations.findMembership = async () => null;
    await expect(
      service.listMembers(
        { type: ActorType.HubUser, id: "5dfa8c82-bdcd-4ddf-a8ce-69b101b4c836" },
        organizationId,
        { limit: 20 },
      ),
    ).rejects.toBe(organizationErrors.notFound);
  });

  it("resolves member display names in one batched lookup per page", async () => {
    const lookup = vi.fn(
      async (ids: readonly string[]): Promise<ReadonlyMap<string, HubUserProfile>> =>
        new Map(ids.map((id) => [id, profile(id)])),
    );
    const { organizations, service } = fixture(undefined, { lookup, getEmail: async () => null });
    organizations.findById = async () => organization();
    organizations.findMembership = async (_organizationId, memberId) => membership(memberId);
    organizations.listMembers = async () => [membership(userId), membership(otherUserId)];

    const page = await service.listMembers(
      { type: ActorType.HubUser, id: userId },
      organizationId,
      { limit: 20 },
    );

    expect(page.items.map((item) => item.username)).toEqual([
      `name-${userId.slice(0, 4)}`,
      `name-${otherUserId.slice(0, 4)}`,
    ]);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith([userId, otherUserId], organizationId);
  });

  it("keeps the member page available when the directory degrades", async () => {
    const failing: UserDirectory = {
      getEmail: async () => null,
      lookup: async () => {
        throw new Error("user service down");
      },
    };
    const { organizations, service } = fixture(undefined, failing);
    organizations.findById = async () => organization();
    organizations.findMembership = async (_organizationId, memberId) => membership(memberId);
    organizations.listMembers = async () => [membership(userId)];

    const page = await service.listMembers(
      { type: ActorType.HubUser, id: userId },
      organizationId,
      { limit: 20 },
    );

    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.username).toBeNull();
  });

  it("invalidates the organization access cache after a successful soft delete", async () => {
    const accessCache = mockPort<OrganizationAccessCache>();
    const { organizations, service } = fixture(accessCache);
    organizations.softDelete = async () => ({
      organization: { ...organization(), isDeleted: true },
      changed: true,
    });

    await service.softDelete({ type: ActorType.AdminUser, id: adminId }, organizationId, "req-1");
    expect(accessCache.invalidateOrganization).toHaveBeenCalledWith(organizationId);

    organizations.softDelete = async () => null;
    await expect(
      service.softDelete({ type: ActorType.AdminUser, id: adminId }, organizationId, "req-2"),
    ).rejects.toBe(organizationErrors.notFound);
    expect(accessCache.invalidateOrganization).toHaveBeenCalledTimes(1);
  });
});

function fixture(accessCache?: OrganizationAccessCache, userDirectory?: UserDirectory) {
  const organizations = mockPort<OrganizationRepository>();
  const audits = mockPort<AuditRepository>();
  const transaction = transactionWith<OrganizationRepositories>({ organizations, audits });
  return {
    organizations,
    audits,
    service: new OrganizationService(transaction, () => fixedNow, accessCache, userDirectory),
  };
}

function organization(id = organizationId, ownerHubUserId = userId, name = "Acme"): Organization {
  return {
    id,
    ownerHubUserId,
    name,
    status: "active",
    isDeleted: false,
    createdAt: fixedNow,
    updatedAt: fixedNow,
  };
}

function profile(hubUserId: string): HubUserProfile {
  return { id: hubUserId, username: `name-${hubUserId.slice(0, 4)}`, avatarUri: null };
}

function membership(
  hubUserId: string,
  role: OrganizationMembership["role"] = "collaborator",
): OrganizationMembership {
  return {
    id: crypto.randomUUID(),
    organizationId,
    hubUserId,
    role,
    isDeleted: false,
    createdAt: fixedNow,
    updatedAt: fixedNow,
  };
}
