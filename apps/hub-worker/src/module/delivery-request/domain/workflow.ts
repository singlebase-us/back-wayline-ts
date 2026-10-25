import {
  boolean,
  customType,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { VersionPayload } from "./version-payload";

export type WorkflowActor = { type: "user" | "admin" | "agent"; id: string };
const hub = pgSchema("hub");
const date = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const hash = customType<{ data: string; driverData: Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (value) =>
    Uint8Array.from(value.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16)),
  fromDriver: (value) => Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join(""),
});
export const deliveryRequestVersions = hub.table("delivery_request_versions", {
  id: uuid("id").primaryKey(),
  deliveryRequestId: uuid("delivery_request_id").notNull(),
  versionPayload: jsonb("version_payload").$type<VersionPayload>().notNull(),
  contentHash: hash("content_hash").notNull(),
  name: varchar("name", { length: 255 }),
  description: text("description"),
  isAutosaved: boolean("is_autosaved").notNull(),
  sourceAgentAnalysisId: uuid("source_agent_analysis_id"),
  createdByType: varchar("created_by_type", { length: 16 })
    .$type<WorkflowActor["type"] | "system">()
    .notNull(),
  createdById: uuid("created_by_id"),
  createdAt: date("created_at").notNull(),
});
export const deliveryRequestEditLeases = hub.table("delivery_request_edit_leases", {
  deliveryRequestId: uuid("delivery_request_id").primaryKey(),
  editorType: varchar("editor_type", { length: 16 }).$type<"user" | "admin">().notNull(),
  editorId: uuid("editor_id").notNull(),
  leaseToken: uuid("lease_token").notNull(),
  expiresAt: date("expires_at").notNull(),
  acquiredAt: date("acquired_at").notNull(),
  updatedAt: date("updated_at").notNull(),
});
export const changeStatuses = [
  "waiting_review",
  "changes_requested",
  "applied",
  "withdrawn",
] as const;
export const deliveryRequestChanges = hub.table("delivery_request_changes", {
  id: uuid("id").primaryKey(),
  deliveryRequestId: uuid("delivery_request_id").notNull(),
  baselineVersionId: uuid("baseline_version_id").notNull(),
  candidateVersionId: uuid("candidate_version_id").notNull(),
  status: varchar("status", { length: 32 }).$type<(typeof changeStatuses)[number]>().notNull(),
  userConfirmedVersionId: uuid("user_confirmed_version_id"),
  userConfirmedAt: date("user_confirmed_at"),
  adminConfirmedVersionId: uuid("admin_confirmed_version_id"),
  adminConfirmedBy: uuid("admin_confirmed_by"),
  adminConfirmedAt: date("admin_confirmed_at"),
  feedback: text("feedback"),
  lockVersion: integer("lock_version").notNull(),
  createdByType: varchar("created_by_type", { length: 16 })
    .$type<WorkflowActor["type"]>()
    .notNull(),
  createdById: uuid("created_by_id").notNull(),
  updatedByType: varchar("updated_by_type", { length: 16 })
    .$type<WorkflowActor["type"]>()
    .notNull(),
  updatedById: uuid("updated_by_id").notNull(),
  appliedAt: date("applied_at"),
  withdrawnAt: date("withdrawn_at"),
  createdAt: date("created_at").notNull(),
  updatedAt: date("updated_at").notNull(),
});
export type DeliveryRequestVersion = typeof deliveryRequestVersions.$inferSelect;
export type DeliveryRequestVersionSummary = Omit<DeliveryRequestVersion, "versionPayload">;
export type EditLease = typeof deliveryRequestEditLeases.$inferSelect;
export type DeliveryRequestChange = typeof deliveryRequestChanges.$inferSelect;
