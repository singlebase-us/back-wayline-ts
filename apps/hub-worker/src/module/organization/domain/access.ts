export interface OrganizationAccessPolicy {
  exists(organizationId: string): Promise<boolean>;
  hasMembership(organizationId: string, hubUserId: string): Promise<boolean>;
}
