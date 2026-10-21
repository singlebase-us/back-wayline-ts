import { integer, pgSchema, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { deliveryRequests } from "../../delivery-request/domain/delivery-request";

export const taskNodeTypes = ["task", "summary"] as const;
export const taskNodeStatuses = ["not_started", "designing", "implementing", "completed"] as const;
export const taskPriorities = ["low", "medium", "high", "urgent"] as const;

export type TaskNodeType = (typeof taskNodeTypes)[number];
export type TaskNodeStatus = (typeof taskNodeStatuses)[number];
export type TaskPriority = (typeof taskPriorities)[number];

const hub = pgSchema("hub");

export const taskNodeIdentities = hub.table(
  "task_node_identities",
  {
    id: uuid("id").primaryKey(),
    deliveryRequestId: uuid("delivery_request_id")
      .notNull()
      .references(() => deliveryRequests.id, { onDelete: "restrict" }),
    nodeRef: varchar("node_ref", { length: 64 }).notNull(),
    nodeType: varchar("node_type", { length: 32 }).$type<TaskNodeType>().notNull(),
    commentCount: integer("comment_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("task_node_identities_request_ref_unique").on(
      table.deliveryRequestId,
      table.nodeRef,
    ),
  ],
);

export const taskNodeExecutionStates = hub.table("task_node_execution_states", {
  taskNodeId: uuid("task_node_id")
    .primaryKey()
    .references(() => taskNodeIdentities.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 32 })
    .$type<TaskNodeStatus>()
    .notNull()
    .default("not_started"),
  priority: varchar("priority", { length: 32 }).$type<TaskPriority>().notNull().default("medium"),
  plannedStartAt: timestamp("planned_start_at", { withTimezone: true, mode: "date" }),
  assigneeDeveloperProfileIds: uuid("assignee_developer_profile_ids").array().notNull().default([]),
  lockVersion: integer("lock_version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export type TaskNodeIdentity = typeof taskNodeIdentities.$inferSelect;
export type TaskNodeExecutionState = typeof taskNodeExecutionStates.$inferSelect;
