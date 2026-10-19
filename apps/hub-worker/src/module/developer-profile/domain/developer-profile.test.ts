import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { developerProfiles } from "./developer-profile";

describe("developer profile data contract", () => {
  it("maps to the migration table", () => {
    expect(drizzle.mock().select().from(developerProfiles).toSQL().sql).toContain(
      'from "hub"."developer_profiles"',
    );
  });
});
