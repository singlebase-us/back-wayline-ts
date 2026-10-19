import type { HubState } from "../../shared/infra/in-memory-hub-state";
import type { OrganizationAccessPolicy } from "../domain/access";

export class InMemoryOrganizationAccess implements OrganizationAccessPolicy {
  constructor(private readonly state: HubState) {}

  async exists(organizationId: string): Promise<boolean> {
    return this.state.organizations.some(
      (organization) => organization.id === organizationId && !organization.isDeleted,
    );
  }

  async hasMembership(organizationId: string, hubUserId: string): Promise<boolean> {
    return (
      (await this.exists(organizationId)) &&
      this.state.memberships.some(
        (membership) =>
          membership.organizationId === organizationId &&
          membership.hubUserId === hubUserId &&
          !membership.isDeleted,
      )
    );
  }
}
