import { z } from "zod";
import { pageQuerySchema, type Page } from "../../shared/app/pagination";
import {
  organizationRoles,
  organizationNameMaxLength,
  organizationStatuses,
  type Organization,
  type OrganizationRole,
} from "../domain/organization";

export const organizationStatusSchema = z.enum(organizationStatuses);
export const organizationPathSchema = z.object({ id: z.uuid() });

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
    current_user_role: z.enum(organizationRoles),
  })
  .meta({ id: "OrganizationUserView" });

export const organizationAdminSchema = z
  .object(organizationBaseShape)
  .meta({ id: "OrganizationAdminView" });

export const createOrganizationRequestSchema = z
  .object({ name: z.string().min(1).max(organizationNameMaxLength) })
  .strict()
  .meta({ id: "CreateOrganizationRequest" });

export const updateOrganizationRequestSchema = z
  .object({
    name: z.string().min(1).max(organizationNameMaxLength).optional(),
    status: organizationStatusSchema.optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.status !== undefined)
  .meta({ id: "UpdateOrganizationRequest" });

const listOrganizationsQueryInputSchema = pageQuerySchema.extend({
  status: organizationStatusSchema.optional(),
});

export const listOrganizationsQuerySchema = listOrganizationsQueryInputSchema;

export const listAdminOrganizationsQuerySchema = listOrganizationsQueryInputSchema
  .extend({ owner_hub_user_id: z.uuid().optional() })
  .transform(({ owner_hub_user_id, ...query }) => ({
    ...query,
    ...(owner_hub_user_id === undefined ? {} : { ownerHubUserId: owner_hub_user_id }),
  }));

export const deletedOrganizationSchema = z
  .object({ id: z.uuid() })
  .meta({ id: "OrganizationDeletedView" });

export type CreateOrganizationRequest = z.output<typeof createOrganizationRequestSchema>;
export type UpdateOrganizationRequest = z.output<typeof updateOrganizationRequestSchema>;
export type ListOrganizationsRequest = z.output<typeof listAdminOrganizationsQuerySchema>;
export type DeletedOrganizationResult = z.output<typeof deletedOrganizationSchema>;
export type OrganizationAdminView = z.output<typeof organizationAdminSchema>;
export type OrganizationUserView = z.output<typeof organizationUserSchema>;

export interface OrganizationResult {
  organization: Organization;
  currentUserRole?: OrganizationRole;
}

export type OrganizationPage = Page<OrganizationResult>;
