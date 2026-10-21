import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { organizations } from "../../organization/domain/organization";

export const deliveryRequestStatuses = ["planning", "developing", "completed"] as const;

export type DeliveryRequestStatus = (typeof deliveryRequestStatuses)[number];

const hubSchema = pgSchema("hub");

export const taskGroups = hubSchema.table(
  "task_groups",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 128 }),
    isDefault: boolean("is_default").notNull().default(false),
    isDeleted: boolean("is_deleted").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("task_groups_active_name_unique")
      .on(table.organizationId, sql`lower(${table.name})`)
      .where(sql`${table.isDeleted} = FALSE`),
    uniqueIndex("task_groups_active_default_unique")
      .on(table.organizationId)
      .where(sql`${table.isDefault} = TRUE AND ${table.isDeleted} = FALSE`),
  ],
);

export const deliveryRequests = hubSchema.table(
  "delivery_requests",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    taskGroupId: uuid("task_group_id")
      .notNull()
      .references(() => taskGroups.id, { onDelete: "restrict" }),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description").notNull().default(""),
    status: varchar("status", { length: 32 }).$type<DeliveryRequestStatus>().notNull(),
    currentVersionId: uuid("current_version_id").notNull(),
    publishedVersionId: uuid("published_version_id").notNull(),
    lockVersion: integer("lock_version").notNull().default(0),
    userId: uuid("user_id").notNull(),
    isDeleted: boolean("is_deleted").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("delivery_requests_global_page_idx")
      .on(table.createdAt.desc(), table.id.desc())
      .where(sql`${table.isDeleted} = FALSE`),
    index("delivery_requests_user_page_idx")
      .on(table.userId, table.createdAt.desc(), table.id.desc())
      .where(sql`${table.isDeleted} = FALSE`),
    index("delivery_requests_status_page_idx")
      .on(table.status, table.createdAt.desc(), table.id.desc())
      .where(sql`${table.isDeleted} = FALSE`),
    index("delivery_requests_organization_page_idx").on(
      table.organizationId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
  ],
);

export type TaskGroup = typeof taskGroups.$inferSelect;
export type DeliveryRequest = typeof deliveryRequests.$inferSelect;
