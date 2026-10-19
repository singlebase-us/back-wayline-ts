import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { organizations } from "./organization-schema";

describe("organization Drizzle schema", () => {
  it("matches the SQL migration schema and columns", () => {
    const database = drizzle.mock();
    const query = database.select().from(organizations).toSQL();

    expect(query.sql).toContain('from "hub"."organizations"');
    expect(query.sql).toContain('"owner_hub_user_id"');
    expect(query.sql).toContain('"created_at"');
    expect(query.sql).toContain('"is_deleted"');
  });
});
