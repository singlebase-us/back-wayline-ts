import { PostgresWorkflowStore } from "../../module/delivery-request/infra/postgres-workflow-store";
import { PostgresAuditRepository } from "../../module/audit/infra/postgres-audit-repository";
import { PostgresDeliveryRequestRepository } from "../../module/delivery-request/infra/postgres-delivery-request-repository";
import { PostgresDeveloperProfileRepository } from "../../module/developer-profile/infra/postgres-developer-profile-repository";
import { PostgresDeveloperEligibility } from "../../module/developer-profile/infra/postgres-developer-eligibility";
import { PostgresOrganizationAccess } from "../../module/organization/infra/postgres-organization-access";
import { PostgresOrganizationRepository } from "../../module/organization/infra/postgres-organization-repository";
import { PostgresTaskExecutionStore } from "../../module/task-execution/infra/postgres-task-execution-store";
import { PostgresTaskDiscussionStore } from "../../module/task-discussion/infra/postgres-task-discussion-store";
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
        organizationAccess: new PostgresOrganizationAccess(provider),
        developerEligibility: new PostgresDeveloperEligibility(provider),
        taskExecutions: new PostgresTaskExecutionStore(provider),
        workflow: new PostgresWorkflowStore(provider),
        deliveryRequests: new PostgresDeliveryRequestRepository(provider),
        taskDiscussions: new PostgresTaskDiscussionStore(provider),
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
