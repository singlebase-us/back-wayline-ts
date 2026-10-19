import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  pgSchema,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const organizationStatuses = ["active", "suspended", "archived"] as const;
export const organizationRoles = ["owner", "collaborator"] as const;

export type OrganizationStatus = (typeof organizationStatuses)[number];
export type OrganizationRole = (typeof organizationRoles)[number];

export const hubSchema = pgSchema("hub");

export const organizations = hubSchema.table("organizations", {
  id: uuid("id").primaryKey(),
  ownerHubUserId: uuid("owner_hub_user_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  status: varchar("status", { length: 32 }).$type<OrganizationStatus>().notNull(),
  isDeleted: boolean("is_deleted").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const organizationMemberships = hubSchema.table(
  "organization_memberships",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    hubUserId: uuid("hub_user_id").notNull(),
    role: varchar("role", { length: 32 }).$type<OrganizationRole>().notNull(),
    isDeleted: boolean("is_deleted").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("organization_memberships_active_user_unique")
      .on(table.organizationId, table.hubUserId)
      .where(sql`${table.isDeleted} = FALSE`),
    uniqueIndex("organization_memberships_active_owner_unique")
      .on(table.organizationId)
      .where(sql`${table.role} = 'owner' AND ${table.isDeleted} = FALSE`),
    index("organization_memberships_user_page_idx")
      .on(table.hubUserId, table.createdAt.desc(), table.id.desc())
      .where(sql`${table.isDeleted} = FALSE`),
  ],
);

export type Organization = typeof organizations.$inferSelect;
export type OrganizationMembership = typeof organizationMemberships.$inferSelect;

export interface OrganizationAccess {
  organization: Organization;
  role?: OrganizationRole;
}
