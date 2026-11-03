import { jsonb, pgSchema, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

export type AuditResourceType =
  | "organization"
  | "organization_invitation"
  | "developer_profile"
  | "task_group"
  | "delivery_request"
  | "delivery_request_version"
  | "delivery_request_change"
  | "task_node"
  | "task_node_comment"
  | "dependency_edge"
  | "service_point_ledger_entry";

const hubSchema = pgSchema("hub");

export const auditEvents = hubSchema.table("audit_events", {
  id: uuid("id").primaryKey(),
  actorType: varchar("actor_type", { length: 32 })
    .$type<"user" | "admin" | "agent" | "system">()
    .notNull(),
  actorId: uuid("actor_id").notNull(),
  action: varchar("action", { length: 128 }).notNull(),
  resourceType: varchar("resource_type", { length: 64 }).$type<AuditResourceType>().notNull(),
  resourceId: uuid("resource_id").notNull(),
  organizationId: uuid("organization_id"),
  requestId: varchar("request_id", { length: 128 }).notNull(),
  changes: jsonb("changes").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export type AuditEvent = typeof auditEvents.$inferSelect;
