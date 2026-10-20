import {
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

const aiSchema = pgSchema("ai");

export const agentPrompts = aiSchema.table(
  "agent_prompts",
  {
    id: uuid("id").primaryKey(),
    promptKey: varchar("prompt_key", { length: 128 }).notNull(),
    promptContent: text("prompt_content").notNull(),
    version: integer("version").notNull(),
    createdByAdminId: uuid("created_by_admin_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("agent_prompts_key_version_unique").on(table.promptKey, table.version),
    index("agent_prompts_latest_idx").on(table.promptKey, table.version.desc()),
  ],
);

export type AgentPrompt = typeof agentPrompts.$inferSelect;

export interface CreateAgentPromptVersion {
  id: string;
  promptKey: string;
  promptContent: string;
  createdByAdminId: string;
  createdAt: Date;
}

export interface SoftDeleteAgentPromptResult {
  promptKey: string;
  changed: boolean;
}

export interface RollbackAgentPrompt {
  id: string;
  promptKey: string;
  targetVersion: number;
  createdByAdminId: string;
  createdAt: Date;
}
