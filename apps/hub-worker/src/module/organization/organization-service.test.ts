/* eslint-disable @typescript-eslint/unbound-method -- repository methods are Vitest mocks */
import { describe, expect, it } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { mockPort, transactionWith } from "@wayline/testing";
import type { AuditRepository } from "../audit/domain/repository";
import type { OrganizationAccessCache } from "../shared/app/cache";
import type { OrganizationRepositories } from "../shared/app/transaction";
import { organizationErrors } from "./domain/error";
import type { Organization, OrganizationMembership } from "./domain/organization";
import type { OrganizationRepository } from "./domain/repository";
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

function fixture(accessCache?: OrganizationAccessCache) {
  const organizations = mockPort<OrganizationRepository>();
  const audits = mockPort<AuditRepository>();
  const transaction = transactionWith<OrganizationRepositories>({ organizations, audits });
  return {
    organizations,
    audits,
    service: new OrganizationService(transaction, () => fixedNow, accessCache),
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
    createdAt: fixedNow,
    updatedAt: fixedNow,
  };
}
