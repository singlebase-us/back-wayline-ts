import type { Organization } from "./organization";

export interface OrganizationRepository {
  findActiveByOwner(ownerHubUserId: string): Promise<Organization | null>;
}
