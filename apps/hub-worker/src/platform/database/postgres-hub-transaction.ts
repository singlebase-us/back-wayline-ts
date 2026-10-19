import { PostgresAuditRepository } from "../../module/audit/infra/postgres-audit-repository";
import { PostgresDeveloperProfileRepository } from "../../module/developer-profile/infra/postgres-developer-profile-repository";
import { PostgresOrganizationRepository } from "../../module/organization/infra/postgres-organization-repository";
import type { HubRepositories, HubTransaction } from "../../module/shared/app/transaction";
import type { PostgresClient, PostgresDatabase, PostgresDatabaseProvider } from "./postgres-client";

export class PostgresHubTransaction implements HubTransaction {
  constructor(private readonly client: PostgresClient) {}

  async run<T>(operation: (repositories: HubRepositories) => Promise<T>): Promise<T> {
    return await this.client.withTransaction(async (database) => {
      const provider = boundDatabase(database);
      return await operation({
        organizations: new PostgresOrganizationRepository(provider),
        developerProfiles: new PostgresDeveloperProfileRepository(provider),
        audits: new PostgresAuditRepository(provider),
      });
    });
  }
}

function boundDatabase(database: PostgresDatabase): PostgresDatabaseProvider {
  return {
    async withDatabase<T>(operation: (database: PostgresDatabase) => Promise<T>): Promise<T> {
      return await operation(database);
    },
  };
}
