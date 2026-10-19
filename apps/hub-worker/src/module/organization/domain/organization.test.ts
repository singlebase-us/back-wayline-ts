import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { organizationErrors } from "./error";
import {
  buildOrganization,
  normalizeOrganizationUpdate,
  organizationMemberships,
  organizations,
  planOrganizationUpdate,
  type Organization,
} from "./organization";

const now = new Date("2026-10-19T08:00:00.000Z");

describe("organization data contracts", () => {
  it("maps organizations and memberships to the migration schema", () => {
    const database = drizzle.mock();
    const query = database.select().from(organizations).toSQL();

    expect(query.sql).toContain('from "hub"."organizations"');
    expect(query.sql).toContain('"owner_hub_user_id"');
    expect(query.sql).toContain('"created_at"');
    expect(query.sql).toContain('"is_deleted"');
    expect(database.select().from(organizationMemberships).toSQL().sql).toContain(
      'from "hub"."organization_memberships"',
    );
  });

  it("creates a normalized active organization and owner membership", () => {
    const result = buildOrganization(
      {
        organizationId: "b7c808f9-7979-4cb5-ac33-79b21c5befdb",
        membershipId: "f02bd6ee-b891-47ac-892a-8f12678c4c9b",
      },
      "9f723f10-b43b-4a79-9a22-97c1de38cf27",
      " Acme ",
      now,
    );

    expect(result.organization).toMatchObject({ name: "Acme", status: "active" });
    expect(result.membership).toMatchObject({
      organizationId: result.organization.id,
      hubUserId: result.organization.ownerHubUserId,
      role: "owner",
    });
  });

  it("normalizes updates and enforces the terminal archived state", () => {
    const organization = activeOrganization();
    const normalized = normalizeOrganizationUpdate({ name: " Renamed ", status: "suspended" });

    expect(planOrganizationUpdate(organization, normalized)).toEqual({
      patch: { name: "Renamed", status: "suspended" },
      changes: {
        name: { from: "Acme", to: "Renamed" },
        status: { from: "active", to: "suspended" },
      },
    });
    expect(() =>
      planOrganizationUpdate({ ...organization, status: "archived" }, { name: "Too late" }),
    ).toThrow(organizationErrors.stateConflict);
  });
});

function activeOrganization(): Organization {
  return {
    id: "b7c808f9-7979-4cb5-ac33-79b21c5befdb",
    ownerHubUserId: "9f723f10-b43b-4a79-9a22-97c1de38cf27",
    name: "Acme",
    status: "active",
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}
