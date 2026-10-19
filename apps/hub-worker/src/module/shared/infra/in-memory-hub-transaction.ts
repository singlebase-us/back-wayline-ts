import { InMemoryAuditRepository } from "../../audit/infra/in-memory-audit-repository";
import type { DeveloperProfile } from "../../developer-profile/domain/developer-profile";
import { InMemoryDeveloperProfileRepository } from "../../developer-profile/infra/in-memory-developer-profile-repository";
import type { Organization, OrganizationMembership } from "../../organization/domain/organization";
import { InMemoryOrganizationRepository } from "../../organization/infra/in-memory-organization-repository";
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

  snapshot(): Readonly<HubState> {
    return structuredClone(this.state);
  }
}
