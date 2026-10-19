import { z } from "@hono/zod-openapi";
import type { OrganizationResult } from "../app/dto";
import type { Organization } from "../domain/organization";

export const organizationStatusSchema = z.enum(["active", "suspended", "archived"]);

const organizationBaseShape = {
  id: z.uuid(),
  owner_hub_user_id: z.uuid(),
  name: z.string(),
  status: organizationStatusSchema,
  created_at: z.iso.datetime({ offset: true }),
  updated_at: z.iso.datetime({ offset: true }),
};

export const organizationUserSchema = z
  .object({
    ...organizationBaseShape,
    current_user_role: z.enum(["owner", "collaborator"]),
  })
  .openapi("OrganizationUserView");

export const organizationAdminSchema = z
  .object(organizationBaseShape)
  .openapi("OrganizationAdminView");

export const deletedOrganizationSchema = z
  .object({ id: z.uuid() })
  .openapi("OrganizationDeletedView");

export function presentOrganization(organization: Organization) {
  return {
    id: organization.id,
    owner_hub_user_id: organization.ownerHubUserId,
    name: organization.name,
    status: organization.status,
    created_at: organization.createdAt.toISOString(),
    updated_at: organization.updatedAt.toISOString(),
  };
}

export function presentUserOrganization(result: OrganizationResult) {
  if (!result.currentUserRole) throw new Error("user organization result must include role");
  return {
    ...presentOrganization(result.organization),
    current_user_role: result.currentUserRole,
  };
}
