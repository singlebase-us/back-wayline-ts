import { PostgresWorkflowStore } from "../../module/delivery-request/infra/postgres-workflow-store";
import { CachedWorkflowStore } from "../../module/delivery-request/infra/cached-workflow-store";
import { PostgresAuditRepository } from "../../module/audit/infra/postgres-audit-repository";
import { PostgresDeliveryRequestRepository } from "../../module/delivery-request/infra/postgres-delivery-request-repository";
import { PostgresDeveloperProfileRepository } from "../../module/developer-profile/infra/postgres-developer-profile-repository";
import { PostgresDeveloperEligibility } from "../../module/developer-profile/infra/postgres-developer-eligibility";
import { PostgresOrganizationAccess } from "../../module/organization/infra/postgres-organization-access";
import { PostgresOrganizationInvitationRepository } from "../../module/organization/infra/postgres-organization-invitation-repository";
import { PostgresOrganizationRepository } from "../../module/organization/infra/postgres-organization-repository";
import { PostgresTaskExecutionStore } from "../../module/task-execution/infra/postgres-task-execution-store";
import { PostgresTaskDiscussionStore } from "../../module/task-discussion/infra/postgres-task-discussion-store";
import { PostgresServicePointStore } from "../../module/service-point/infra/postgres-service-point-store";
import type { OrganizationAccessCache, WorkflowVersionCache } from "../../module/shared/app/cache";
import type { HubRepositories, HubTransaction } from "./hub-repositories";
import type { PostgresClient, PostgresDatabase, PostgresDatabaseProvider } from "./postgres-client";

export interface HubTransactionCaches {
  organizationAccess?: OrganizationAccessCache | undefined;
  workflowVersions?: WorkflowVersionCache | undefined;
}

export class PostgresHubTransaction implements HubTransaction {
  constructor(
    private readonly client: PostgresClient,
    private readonly caches: HubTransactionCaches = {},
  ) {}

  async run<T>(operation: (repositories: HubRepositories) => Promise<T>): Promise<T> {
    return await this.client.withTransaction(async (database) => {
      const provider = boundDatabase(database);
      const organizationAccess = new PostgresOrganizationAccess(provider);
      const workflow = new PostgresWorkflowStore(provider);
      return await operation({
        organizations: new PostgresOrganizationRepository(provider),
        invitations: new PostgresOrganizationInvitationRepository(provider),
        developerProfiles: new PostgresDeveloperProfileRepository(provider),
        organizationAccess: this.caches.organizationAccess
          ? this.caches.organizationAccess.decorate(organizationAccess)
          : organizationAccess,
        developerEligibility: new PostgresDeveloperEligibility(provider),
        taskExecutions: new PostgresTaskExecutionStore(provider),
        workflow: this.caches.workflowVersions
          ? new CachedWorkflowStore(workflow, this.caches.workflowVersions)
          : workflow,
        deliveryRequests: new PostgresDeliveryRequestRepository(provider),
        taskDiscussions: new PostgresTaskDiscussionStore(provider),
        servicePoints: new PostgresServicePointStore(provider),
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
