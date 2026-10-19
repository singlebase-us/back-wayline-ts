import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { organizationMemberships, organizations } from "./organization";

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
});
