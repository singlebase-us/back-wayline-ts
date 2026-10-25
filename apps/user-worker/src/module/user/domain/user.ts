import {
  boolean,
  inet,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export type UserStatus = "active" | "disabled";
export type ContactInfo = Record<string, string>;
export type PasswordResetStatus = "pending" | "consumed" | "expired" | "revoked";
export type PasswordResetDeliveryStatus = "queued" | "sent" | "failed";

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

  const cliDeviceAuthorization = schema.table("cli_device_authorization", {
    id: uuid("id").primaryKey(),
    deviceCodeHash: varchar("device_code_hash", { length: 64 }).notNull(),
    userCodeHash: varchar("user_code_hash", { length: 64 }).notNull(),
    clientId: varchar("client_id", { length: 64 }).notNull(),
    deviceName: varchar("device_name", { length: 128 }).notNull(),
    status: varchar("status", { length: 32 })
      .$type<"pending" | "approved" | "denied" | "consumed" | "expired">()
      .notNull(),
    hubUserId: uuid("hub_user_id").references(() => hubUser.id, { onDelete: "restrict" }),
    pollIntervalSeconds: integer("poll_interval_seconds").notNull(),
    lastPolledAt: timestamp("last_polled_at", { withTimezone: true, mode: "date" }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    approvedAt: timestamp("approved_at", { withTimezone: true, mode: "date" }),
    deniedAt: timestamp("denied_at", { withTimezone: true, mode: "date" }),
    consumedAt: timestamp("consumed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  });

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
    cliDeviceAuthorization,
    passwordResetToken: schema.table(
      "password_reset_tokens",
      {
        id: uuid("id").primaryKey(),
        hubUserId: uuid("hub_user_id")
          .notNull()
          .references(() => hubUser.id, { onDelete: "restrict" }),
        tokenHash: varchar("token_hash", { length: 64 }).notNull(),
        status: varchar("status", { length: 32 })
          .$type<PasswordResetStatus>()
          .notNull()
          .default("pending"),
        expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
        consumedAt: timestamp("consumed_at", { withTimezone: true, mode: "date" }),
        deliveryStatus: varchar("delivery_status", { length: 32 })
          .$type<PasswordResetDeliveryStatus>()
          .notNull()
          .default("queued"),
        deliveryAttempts: integer("delivery_attempts").notNull().default(0),
        createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
          .notNull()
          .defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
          .notNull()
          .defaultNow(),
      },
      (table) => [uniqueIndex("password_reset_tokens_token_hash_unique").on(table.tokenHash)],
    ),
    cliSession: schema.table("cli_session", {
      id: uuid("id").primaryKey(),
      hubUserId: uuid("hub_user_id")
        .notNull()
        .references(() => hubUser.id, { onDelete: "restrict" }),
      clientId: varchar("client_id", { length: 64 }).notNull(),
      displayName: varchar("display_name", { length: 128 }).notNull(),
      refreshTokenHash: varchar("refresh_token_hash", { length: 64 }).notNull(),
      refreshGeneration: integer("refresh_generation").notNull().default(0),
      status: varchar("status", { length: 32 }).$type<"active" | "revoked" | "expired">().notNull(),
      absoluteExpiresAt: timestamp("absolute_expires_at", {
        withTimezone: true,
        mode: "date",
      }).notNull(),
      idleExpiresAt: timestamp("idle_expires_at", { withTimezone: true, mode: "date" }).notNull(),
      lastUsedAt: timestamp("last_used_at", { withTimezone: true, mode: "date" }).notNull(),
      revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
      revokeReason: varchar("revoke_reason", { length: 64 }),
      createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
        .notNull()
        .defaultNow(),
      updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
        .notNull()
        .defaultNow(),
    }),
  };
}

export type User = ReturnType<typeof createUserTables>["hubUser"]["$inferSelect"];
export type RefreshTokenRevocation = ReturnType<
  typeof createUserTables
>["refreshTokenRevocation"]["$inferSelect"];
export type CliDeviceAuthorization = ReturnType<
  typeof createUserTables
>["cliDeviceAuthorization"]["$inferSelect"];
export type CliSession = ReturnType<typeof createUserTables>["cliSession"]["$inferSelect"];
export type PasswordResetToken = ReturnType<
  typeof createUserTables
>["passwordResetToken"]["$inferSelect"];

function assertPostgresIdentifier(value: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(value)) {
    throw new Error("USER_DATABASE_SCHEMA must be a valid PostgreSQL identifier");
  }
}
