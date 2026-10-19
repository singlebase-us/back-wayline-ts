import type { HubState } from "../../shared/infra/in-memory-hub-state";
import type { DeveloperEligibility } from "../domain/eligibility";

export class InMemoryDeveloperEligibility implements DeveloperEligibility {
  constructor(private readonly state: HubState) {}

  async allAssignable(developerProfileIds: string[]): Promise<boolean> {
    return developerProfileIds.every((id) =>
      this.state.developerProfiles.some((profile) => profile.id === id && !profile.isDeleted),
    );
  }
}
