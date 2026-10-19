import type { Organization, OrganizationRole, OrganizationStatus } from "../domain/organization";

export interface CreateOrganizationRequest {
  name: string;
}

export interface UpdateOrganizationRequest {
  name?: string;
  status?: OrganizationStatus;
}

export interface ListOrganizationsRequest {
  limit: number;
  cursor?: string;
  status?: OrganizationStatus;
  ownerHubUserId?: string;
}

export interface OrganizationResult {
  organization: Organization;
  currentUserRole?: OrganizationRole;
}

export interface OrganizationPage {
  items: OrganizationResult[];
  nextCursor: string | null;
}

export interface DeletedOrganizationResult {
  id: string;
}
