import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import type { OrganizationAccessPolicy } from "../domain/access";
import { PostgresOrganizationRepository } from "./postgres-organization-repository";

export class PostgresOrganizationAccess implements OrganizationAccessPolicy {
  private readonly organizations: PostgresOrganizationRepository;

  constructor(database: PostgresDatabaseProvider) {
    this.organizations = new PostgresOrganizationRepository(database);
  }

  async exists(organizationId: string): Promise<boolean> {
    return (await this.organizations.findById(organizationId)) !== null;
  }

  async hasMembership(organizationId: string, hubUserId: string): Promise<boolean> {
    if (!(await this.exists(organizationId))) return false;
    return (await this.organizations.findMembership(organizationId, hubUserId)) !== null;
  }
}
