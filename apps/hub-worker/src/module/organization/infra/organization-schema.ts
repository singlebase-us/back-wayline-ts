import { boolean, pgSchema, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import type { OrganizationStatus } from "../domain/organization";

const hubSchema = pgSchema("hub");

export const organizations = hubSchema.table("organizations", {
  id: uuid("id").primaryKey(),
  ownerHubUserId: uuid("owner_hub_user_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  status: varchar("status", { length: 32 }).$type<OrganizationStatus>().notNull(),
  isDeleted: boolean("is_deleted").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});
