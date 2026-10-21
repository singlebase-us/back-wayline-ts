import {
  boolean,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { developerProfiles } from "../../developer-profile/domain/developer-profile";
import { deliveryRequests } from "../../delivery-request/domain/delivery-request";

export const taskNodeTypes = ["task", "summary"] as const;
export const taskNodeStatuses = ["not_started", "designing", "implementing", "completed"] as const;
export const taskPriorities = ["low", "medium", "high", "urgent"] as const;
export const estimateSources = ["manual", "ai"] as const;
export const taskNodeDescriptionMaxLength = 20_000;

export type TaskNodeType = (typeof taskNodeTypes)[number];
export type TaskNodeStatus = (typeof taskNodeStatuses)[number];
export type TaskPriority = (typeof taskPriorities)[number];
export type EstimateSource = (typeof estimateSources)[number];

const hubSchema = pgSchema("hub");

export const taskNodes = hubSchema.table(
  "task_nodes",
  {
    id: uuid("id").primaryKey(),
    deliveryRequestId: uuid("delivery_request_id")
      .notNull()
      .references(() => deliveryRequests.id, { onDelete: "restrict" }),
    nodeRef: varchar("node_ref", { length: 64 }).notNull(),
    nodeType: varchar("node_type", { length: 32 }).$type<TaskNodeType>().notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description").notNull().default(""),
    commentCount: integer("comment_count").notNull().default(0),
    status: varchar("status", { length: 32 }).$type<TaskNodeStatus>(),
    priority: varchar("priority", { length: 32 }).$type<TaskPriority>(),
    plannedStartAt: timestamp("planned_start_at", { withTimezone: true, mode: "date" }),
    estimatedMinutes: integer("estimated_minutes"),
    estimateSource: varchar("estimate_source", { length: 32 }).$type<EstimateSource>(),
    isDeleted: boolean("is_deleted").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("task_nodes_ref_unique").on(table.deliveryRequestId, table.nodeRef)],
);

export const taskNodeDeveloperAssignments = hubSchema.table(
  "task_node_developer_assignments",
  {
    taskNodeId: uuid("task_node_id")
      .notNull()
      .references(() => taskNodes.id, { onDelete: "cascade" }),
    developerProfileId: uuid("developer_profile_id")
      .notNull()
      .references(() => developerProfiles.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "task_node_developer_assignments_pk",
      columns: [table.taskNodeId, table.developerProfileId],
    }),
    index("task_node_developer_assignments_developer_idx").on(
      table.developerProfileId,
      table.taskNodeId,
    ),
  ],
);

export const dependencyEdges = hubSchema.table(
  "dependency_edges",
  {
    id: uuid("id").primaryKey(),
    deliveryRequestId: uuid("delivery_request_id")
      .notNull()
      .references(() => deliveryRequests.id, { onDelete: "restrict" }),
    edgeRef: varchar("edge_ref", { length: 64 }).notNull(),
    predecessorTaskNodeId: uuid("predecessor_task_node_id").notNull(),
    successorTaskNodeId: uuid("successor_task_node_id").notNull(),
    isDeleted: boolean("is_deleted").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("dependency_edges_ref_unique").on(table.deliveryRequestId, table.edgeRef),
  ],
);

export type TaskNodeRecord = typeof taskNodes.$inferSelect;
export type TaskNode = TaskNodeRecord & { assigneeDeveloperProfileIds: string[] };
export type DependencyEdge = typeof dependencyEdges.$inferSelect;
