import { boolean, index, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { developerProfiles } from "../../developer-profile/domain/developer-profile";
import { taskNodeIdentities } from "../../task-execution/domain/task-execution";

const hubSchema = pgSchema("hub");

export const taskNodeComments = hubSchema.table(
  "task_node_comments",
  {
    id: uuid("id").primaryKey(),
    taskNodeId: uuid("task_node_id")
      .notNull()
      .references(() => taskNodeIdentities.id, { onDelete: "restrict" }),
    developerProfileId: uuid("developer_profile_id")
      .notNull()
      .references(() => developerProfiles.id, { onDelete: "restrict" }),
    content: text("content").notNull(),
    isDeleted: boolean("is_deleted").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("task_node_comments_task_node_page_idx").on(table.taskNodeId, table.createdAt, table.id),
  ],
);

export type TaskNodeComment = typeof taskNodeComments.$inferSelect;
