import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { createUserTables } from "./user";

describe("user data contracts", () => {
  it("matches the SQL migration schema and columns", () => {
    const database = drizzle.mock();
    const { hubUser, adminUser, hubUserIdentity } = createUserTables("user");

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
    expect(query.sql).toContain('"avatar_uri"');
    expect(query.sql).toContain('"contact_info"');
    expect(query.sql).toContain('"password_hash"');
    expect(query.sql).toContain('"last_login_ip"');
    expect(database.select({ isDeleted: hubUser.isDeleted }).from(hubUser).toSQL().sql).toContain(
      '"is_deleted"',
    );
    expect(
      database.select({ isDeleted: adminUser.isDeleted }).from(adminUser).toSQL().sql,
    ).toContain('"is_deleted"');
    expect(
      database.select({ isDeleted: hubUserIdentity.isDeleted }).from(hubUserIdentity).toSQL().sql,
    ).toContain('"is_deleted"');
  });

  it("rejects an unsafe configurable schema name", () => {
    expect(() => createUserTables('user"; DROP SCHEMA public')).toThrow(
      "USER_DATABASE_SCHEMA must be a valid PostgreSQL identifier",
    );
  });
});
