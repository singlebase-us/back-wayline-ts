import { describe, expect, it } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { InMemoryHubTransaction } from "../shared/infra/in-memory-hub-transaction";
import { organizationErrors } from "./domain/error";
import type { Organization, OrganizationMembership } from "./domain/organization";
import { OrganizationService } from "./service/organization-service";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const otherUserId = "4a884748-8f72-4d84-956d-c792604a118a";
const adminId = "e2e77051-e1ae-4733-a88c-326823c576d9";
const organizationId = "b7c808f9-7979-4cb5-ac33-79b21c5befdb";
const fixedNow = new Date("2026-10-19T08:00:00.000Z");

describe("organization service", () => {
  it("creates an organization, owner membership and audit event atomically", async () => {
    const transaction = new InMemoryHubTransaction();
    const service = new OrganizationService(transaction, () => fixedNow);

    const result = await service.create(
      { type: ActorType.HubUser, id: userId },
      { name: " Acme " },
      "request-1",
    );

    expect(result).toMatchObject({
      organization: { ownerHubUserId: userId, name: "Acme", status: "active" },
      currentUserRole: "owner",
    });
    const state = transaction.snapshot();
    expect(state.organizations).toHaveLength(1);
    expect(state.memberships).toEqual([
      expect.objectContaining({
        organizationId: result.organization.id,
        hubUserId: userId,
        role: "owner",
      }),
    ]);
    expect(state.auditEvents).toEqual([
      expect.objectContaining({
        actorType: "user",
        actorId: userId,
        action: "organization.created",
        requestId: "request-1",
        createdAt: fixedNow,
      }),
    ]);
  });

  it("applies membership scope to users and full scope to admins", async () => {
    const transaction = new InMemoryHubTransaction();
    const service = new OrganizationService(transaction, () => fixedNow);
    await service.create({ type: ActorType.HubUser, id: userId }, { name: "First" }, "request-1");
    await service.create(
      { type: ActorType.HubUser, id: otherUserId },
      { name: "Second" },
      "request-2",
    );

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
    const transaction = new InMemoryHubTransaction();
    transaction.seedOrganization(organization(), [
      membership(userId, "owner"),
      membership(otherUserId, "collaborator"),
    ]);
    const service = new OrganizationService(transaction, () => fixedNow);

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
    const transaction = new InMemoryHubTransaction();
    transaction.seedOrganization(organization(), [membership(userId, "owner")]);
    const service = new OrganizationService(transaction, () => fixedNow);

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
    const transaction = new InMemoryHubTransaction();
    transaction.seedOrganization(organization(), [membership(userId, "owner")]);
    const service = new OrganizationService(transaction, () => fixedNow);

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

    const state = transaction.snapshot();
    expect(state.organizations[0]?.isDeleted).toBe(true);
    expect(state.memberships).toEqual([expect.objectContaining({ isDeleted: false })]);
    expect(
      state.auditEvents.filter((event) => event.action === "organization.deleted"),
    ).toHaveLength(1);
    await expect(
      service.get({ type: ActorType.AdminUser, id: adminId }, organizationId),
    ).rejects.toBe(organizationErrors.notFound);
    await expect(
      service.list({ type: ActorType.HubUser, id: userId }, { limit: 20 }),
    ).resolves.toMatchObject({ items: [] });
  });
});

function organization(): Organization {
  return {
    id: organizationId,
    ownerHubUserId: userId,
    name: "Acme",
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
