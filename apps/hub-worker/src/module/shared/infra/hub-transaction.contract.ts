import { ActorType } from "@wayline/common/identity";
import { beforeEach, describe, expect, it } from "vitest";
import type { AuditEvent } from "../../audit/domain/audit-event";
import type { DeveloperProfile } from "../../developer-profile/domain/developer-profile";
import type { Organization, OrganizationMembership } from "../../organization/domain/organization";
import type { HubTransaction } from "../app/transaction";

export type HubTransactionFactory = () => HubTransaction | Promise<HubTransaction>;

const ids = {
  organizationA: "11111111-1111-4111-8111-111111111111",
  organizationB: "22222222-2222-4222-8222-222222222222",
  organizationC: "33333333-3333-4333-8333-333333333333",
  owner: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  membership: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  profile: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  audit: "10000000-0000-4000-8000-000000000005",
} as const;

const createdAt = new Date("2026-01-02T03:04:05.000Z");

export function hubTransactionContract(name: string, factory: HubTransactionFactory): void {
  describe(`${name} HubTransaction contract`, () => {
    let transaction: HubTransaction;

    beforeEach(async () => {
      transaction = await factory();
    });

    it("rolls back every repository participating in a failed transaction", async () => {
      await expect(
        transaction.run(async ({ organizations, audits }) => {
          await organizations.createOrganization(organization(ids.organizationA));
          await organizations.createMembership(membership(ids.organizationA));
          await audits.append(auditEvent(ids.organizationA));
          throw new Error("rollback contract");
        }),
      ).rejects.toThrow("rollback contract");

      await transaction.run(async ({ organizations }) => {
        expect(await organizations.findById(ids.organizationA, true)).toBeNull();
      });
    });

    it("keeps soft deletion idempotent and hides deleted Organizations", async () => {
      await transaction.run(async ({ organizations }) => {
        await organizations.createOrganization(organization(ids.organizationA));
        await organizations.createMembership(membership(ids.organizationA));
      });

      await transaction.run(async ({ organizations }) => {
        expect(await organizations.softDelete(ids.organizationA, later(1))).toMatchObject({
          changed: true,
        });
        expect(await organizations.softDelete(ids.organizationA, later(2))).toMatchObject({
          changed: false,
        });
        expect(await organizations.findById(ids.organizationA)).toBeNull();
        expect(await organizations.findById(ids.organizationA, true)).toMatchObject({
          id: ids.organizationA,
          isDeleted: true,
        });
        expect(await organizations.findMembership(ids.organizationA, ids.owner)).toMatchObject({
          role: "owner",
        });
        expect(await organizations.listAll({ limit: 10 })).toEqual([]);
      });
    });

    it("uses stable descending pagination for equal timestamps", async () => {
      await transaction.run(async ({ organizations }) => {
        for (const [id, name] of [
          [ids.organizationA, "A"],
          [ids.organizationB, "B"],
          [ids.organizationC, "C"],
        ] as const) {
          await organizations.createOrganization(organization(id, name));
        }
      });

      await transaction.run(async ({ organizations }) => {
        const first = await organizations.listAll({ limit: 2 });
        expect(first.map((item) => item.id)).toEqual([ids.organizationC, ids.organizationB]);
        const second = await organizations.listAll({
          limit: 2,
          cursor: { createdAt: first[1]!.createdAt, id: first[1]!.id },
        });
        expect(second.map((item) => item.id)).toEqual([ids.organizationA]);
      });
    });

    it("round-trips Developer Profile persistence", async () => {
      await transaction.run(async ({ developerProfiles }) => {
        await developerProfiles.create(profile());
        expect(await developerProfiles.findById(ids.profile)).toMatchObject({
          name: "Developer",
        });
        expect(
          await developerProfiles.update(ids.profile, { bio: "Updated" }, later(1)),
        ).toMatchObject({ bio: "Updated" });
        expect(await developerProfiles.list({ limit: 10 })).toHaveLength(1);
      });
    });
  });
}

function organization(id: string, name = "Studio"): Organization {
  return {
    id,
    ownerHubUserId: ids.owner,
    name,
    status: "active",
    isDeleted: false,
    createdAt,
    updatedAt: createdAt,
  };
}

function membership(organizationId: string): OrganizationMembership {
  return {
    id: ids.membership,
    organizationId,
    hubUserId: ids.owner,
    role: "owner",
    isDeleted: false,
    createdAt,
    updatedAt: createdAt,
  };
}

function profile(): DeveloperProfile {
  return {
    id: ids.profile,
    name: "Developer",
    avatarUrl: null,
    bio: "",
    technologyStack: "TypeScript",
    strengths: "Architecture",
    isDeleted: false,
    createdAt,
    updatedAt: createdAt,
  };
}

function auditEvent(organizationId: string): AuditEvent {
  return {
    id: ids.audit,
    actorType: ActorType.HubUser,
    actorId: ids.owner,
    action: "organization.created",
    resourceType: "organization",
    resourceId: organizationId,
    organizationId,
    requestId: "contract-test",
    changes: {},
    createdAt,
  };
}

function later(seconds: number): Date {
  return new Date(createdAt.getTime() + seconds * 1000);
}
