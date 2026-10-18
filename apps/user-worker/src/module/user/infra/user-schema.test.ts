import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { createUserTables } from "./user-schema";

describe("user Drizzle schema", () => {
  it("matches the SQL migration schema and columns", () => {
    const database = drizzle.mock();
    const { hubUser } = createUserTables("user");

    const query = database
      .insert(hubUser)
      .values({
        id: "00000000-0000-0000-0000-000000000001",
        username: "user",
        email: "user@example.com",
        passwordHash: "hash",
        status: "active",
      })
      .toSQL();

    expect(query.sql).toContain('insert into "user"."hub_user"');
    expect(query.sql).toContain('"password_hash"');
    expect(query.sql).toContain('"last_login_ip"');
  });

  it("rejects an unsafe configurable schema name", () => {
    expect(() => createUserTables('user"; DROP SCHEMA public')).toThrow(
      "USER_DATABASE_SCHEMA must be a valid PostgreSQL identifier",
    );
  });
});
