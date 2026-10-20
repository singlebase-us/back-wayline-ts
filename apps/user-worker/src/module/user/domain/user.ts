import {
  boolean,
  inet,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export type UserStatus = "active" | "disabled";
export type ContactInfo = Record<string, string>;

export function createUserTables(schemaName = "user") {
  assertPostgresIdentifier(schemaName);
  const schema = pgSchema(schemaName);

  const userTable = (name: "hub_user" | "admin_user") =>
    schema.table(name, {
      id: uuid("id").primaryKey(),
      username: varchar("username", { length: 64 }).notNull(),
      email: varchar("email", { length: 320 }).notNull(),
      avatarUri: varchar("avatar_uri", { length: 1024 }),
      contactInfo: jsonb("contact_info").$type<ContactInfo>().notNull().default({}),
      passwordHash: text("password_hash"),
      status: varchar("status", { length: 32 }).$type<UserStatus>().notNull(),
      isDeleted: boolean("is_deleted").notNull().default(false),
      lastLoginAt: timestamp("last_login_at", { withTimezone: true, mode: "date" }),
      lastLoginIp: inet("last_login_ip"),
      createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
        .notNull()
        .defaultNow(),
      updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
        .notNull()
        .defaultNow(),
    });

  const hubUser = userTable("hub_user");

  return {
    hubUser,
    adminUser: userTable("admin_user"),
    hubUserIdentity: schema.table("hub_user_identity", {
      id: uuid("id").primaryKey(),
      hubUserId: uuid("hub_user_id")
        .notNull()
        .references(() => hubUser.id, { onDelete: "restrict" }),
      provider: varchar("provider", { length: 64 }).notNull(),
      providerSubject: varchar("provider_subject", { length: 255 }).notNull(),
      isDeleted: boolean("is_deleted").notNull().default(false),
      createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
        .notNull()
        .defaultNow(),
      updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
        .notNull()
        .defaultNow(),
    }),
    refreshTokenRevocation: schema.table("refresh_token_revocation", {
      tokenId: varchar("token_id", { length: 255 }).primaryKey(),
      actorType: varchar("actor_type", { length: 32 }).notNull(),
      actorId: uuid("actor_id").notNull(),
      expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
      revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" })
        .notNull()
        .defaultNow(),
    }),
  };
}

export type User = ReturnType<typeof createUserTables>["hubUser"]["$inferSelect"];
export type RefreshTokenRevocation = ReturnType<
  typeof createUserTables
>["refreshTokenRevocation"]["$inferSelect"];

function assertPostgresIdentifier(value: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(value)) {
    throw new Error("USER_DATABASE_SCHEMA must be a valid PostgreSQL identifier");
  }
}
