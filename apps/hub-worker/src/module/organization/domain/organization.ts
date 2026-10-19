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
import { organizationErrors } from "./error";

export const organizationStatuses = ["active", "suspended", "archived"] as const;
export const organizationRoles = ["owner", "collaborator"] as const;
export const organizationNameMaxLength = 255;

export type OrganizationStatus = (typeof organizationStatuses)[number];
export type OrganizationRole = (typeof organizationRoles)[number];

export const hubSchema = pgSchema("hub");

export const organizations = hubSchema.table("organizations", {
  id: uuid("id").primaryKey(),
  ownerHubUserId: uuid("owner_hub_user_id").notNull(),
  name: varchar("name", { length: organizationNameMaxLength }).notNull(),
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

export interface OrganizationCreation {
  organization: Organization;
  membership: OrganizationMembership;
}

export interface OrganizationUpdateInput {
  name?: string | undefined;
  status?: OrganizationStatus | undefined;
}

export interface OrganizationUpdatePlan {
  patch: Partial<Pick<Organization, "name" | "status">>;
  changes: Record<string, unknown>;
}

export function buildOrganization(
  ids: { organizationId: string; membershipId: string },
  ownerHubUserId: string,
  name: string,
  now: Date,
): OrganizationCreation {
  const organization: Organization = {
    id: ids.organizationId,
    ownerHubUserId,
    name: normalizeOrganizationName(name),
    status: "active",
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
  const membership: OrganizationMembership = {
    id: ids.membershipId,
    organizationId: organization.id,
    hubUserId: ownerHubUserId,
    role: "owner",
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
  return { organization, membership };
}

export function normalizeOrganizationUpdate(
  input: OrganizationUpdateInput,
): OrganizationUpdateInput {
  if (input.name === undefined && input.status === undefined) {
    throw organizationErrors.invalidInput;
  }
  return {
    ...(input.name === undefined ? {} : { name: normalizeOrganizationName(input.name) }),
    ...(input.status === undefined ? {} : { status: input.status }),
  };
}

export function planOrganizationUpdate(
  organization: Organization,
  input: OrganizationUpdateInput,
): OrganizationUpdatePlan {
  if (organization.status === "archived") throw organizationErrors.stateConflict;
  if (input.status && !allowedTransition(organization.status, input.status)) {
    throw organizationErrors.stateConflict;
  }

  const patch: OrganizationUpdatePlan["patch"] = {};
  const changes: Record<string, unknown> = {};
  if (input.name !== undefined && input.name !== organization.name) {
    patch.name = input.name;
    changes.name = { from: organization.name, to: input.name };
  }
  if (input.status !== undefined && input.status !== organization.status) {
    patch.status = input.status;
    changes.status = { from: organization.status, to: input.status };
  }
  return { patch, changes };
}

function normalizeOrganizationName(value: string): string {
  const name = value.trim();
  if (!name || name.length > organizationNameMaxLength) {
    throw organizationErrors.invalidInput;
  }
  return name;
}

function allowedTransition(current: OrganizationStatus, next: OrganizationStatus): boolean {
  if (current === next) return true;
  if (current === "active") return next === "suspended" || next === "archived";
  if (current === "suspended") return next === "active" || next === "archived";
  return false;
}
