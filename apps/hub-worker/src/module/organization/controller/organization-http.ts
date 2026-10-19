import type { OrganizationAdminView, OrganizationResult, OrganizationUserView } from "../app/dto";
import type { Organization } from "../domain/organization";

export function presentOrganization(organization: Organization): OrganizationAdminView {
  return {
    id: organization.id,
    owner_hub_user_id: organization.ownerHubUserId,
    name: organization.name,
    status: organization.status,
    created_at: organization.createdAt.toISOString(),
    updated_at: organization.updatedAt.toISOString(),
  };
}

export function presentUserOrganization(result: OrganizationResult): OrganizationUserView {
  if (!result.currentUserRole) throw new Error("user organization result must include role");
  return {
    ...presentOrganization(result.organization),
    current_user_role: result.currentUserRole,
  };
}
