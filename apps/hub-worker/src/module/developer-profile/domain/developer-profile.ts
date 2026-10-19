import { sql } from "drizzle-orm";
import { boolean, index, pgSchema, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

const hubSchema = pgSchema("hub");

export const developerProfiles = hubSchema.table(
  "developer_profiles",
  {
    id: uuid("id").primaryKey(),
    name: varchar("name", { length: 128 }).notNull(),
    avatarUrl: varchar("avatar_url", { length: 2048 }),
    bio: text("bio").notNull().default(""),
    technologyStack: text("technology_stack").notNull().default(""),
    strengths: text("strengths").notNull().default(""),
    isDeleted: boolean("is_deleted").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("developer_profiles_page_idx")
      .on(table.createdAt.desc(), table.id.desc())
      .where(sql`${table.isDeleted} = FALSE`),
  ],
);

export type DeveloperProfile = typeof developerProfiles.$inferSelect;
