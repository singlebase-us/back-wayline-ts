import { InMemoryAuditRepository } from "../../audit/infra/in-memory-audit-repository";
import type {
  DeliveryRequest,
  DeliveryRequestRevision,
  TaskGroup,
} from "../../delivery-request/domain/delivery-request";
import { InMemoryDeliveryRequestRepository } from "../../delivery-request/infra/in-memory-delivery-request-repository";
import type { DeveloperProfile } from "../../developer-profile/domain/developer-profile";
import { InMemoryDeveloperProfileRepository } from "../../developer-profile/infra/in-memory-developer-profile-repository";
import { InMemoryDeveloperEligibility } from "../../developer-profile/infra/in-memory-developer-eligibility";
import type { Organization, OrganizationMembership } from "../../organization/domain/organization";
import { InMemoryOrganizationAccess } from "../../organization/infra/in-memory-organization-access";
import { InMemoryOrganizationRepository } from "../../organization/infra/in-memory-organization-repository";
import { InMemoryGraphMutationStore } from "../../task-graph/infra/in-memory-graph-mutation-store";
import { InMemoryTaskDiscussionStore } from "../../task-discussion/infra/in-memory-task-discussion-store";
import type { HubRepositories, HubTransaction } from "../app/transaction";
import { createEmptyHubState, type HubState } from "./in-memory-hub-state";

export class InMemoryHubTransaction implements HubTransaction {
  private state: HubState = createEmptyHubState();

  async run<T>(operation: (repositories: HubRepositories) => Promise<T>): Promise<T> {
    const previous = structuredClone(this.state);
    const state = this.state;
    try {
      return await operation({
        organizations: new InMemoryOrganizationRepository(state),
        developerProfiles: new InMemoryDeveloperProfileRepository(state),
        organizationAccess: new InMemoryOrganizationAccess(state),
        developerEligibility: new InMemoryDeveloperEligibility(state),
        taskGraphs: new InMemoryGraphMutationStore(state),
        deliveryRequests: new InMemoryDeliveryRequestRepository(state),
        taskDiscussions: new InMemoryTaskDiscussionStore(state),
        audits: new InMemoryAuditRepository(state),
      });
    } catch (error) {
      this.state = previous;
      throw error;
    }
  }

  seedOrganization(organization: Organization, memberships: OrganizationMembership[] = []): void {
    this.state.organizations.push(structuredClone(organization));
    this.state.memberships.push(...structuredClone(memberships));
  }

  seedDeveloperProfile(profile: DeveloperProfile): void {
    this.state.developerProfiles.push(structuredClone(profile));
  }

  seedTaskGroup(group: TaskGroup): void {
    this.state.taskGroups.push(structuredClone(group));
  }

  seedDeliveryRequest(request: DeliveryRequest, revisions: DeliveryRequestRevision[] = []): void {
    this.state.deliveryRequests.push(structuredClone(request));
    this.state.deliveryRequestRevisions.push(...structuredClone(revisions));
  }

  snapshot(): Readonly<HubState> {
    return structuredClone(this.state);
  }
}
