import { inet, pgSchema, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import type { UserStatus } from "../domain/user";

export function createUserTables(schemaName = "user") {
  assertPostgresIdentifier(schemaName);
  const schema = pgSchema(schemaName);

  const userTable = (name: "hub_user" | "admin_user") =>
    schema.table(name, {
      id: uuid("id").primaryKey(),
      username: varchar("username", { length: 64 }).notNull(),
      email: varchar("email", { length: 320 }).notNull(),
      passwordHash: text("password_hash"),
      status: varchar("status", { length: 32 }).$type<UserStatus>().notNull(),
      lastLoginAt: timestamp("last_login_at", { withTimezone: true, mode: "date" }),
      lastLoginIp: inet("last_login_ip"),
      createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
        .notNull()
        .defaultNow(),
      updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
        .notNull()
        .defaultNow(),
    });

  return {
    hubUser: userTable("hub_user"),
    adminUser: userTable("admin_user"),
  };
}

function assertPostgresIdentifier(value: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(value)) {
    throw new Error("USER_DATABASE_SCHEMA must be a valid PostgreSQL identifier");
  }
}
