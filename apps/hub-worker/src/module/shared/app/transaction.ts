import type { AuditRepository } from "../../audit/domain/repository";
import type { DeveloperProfileRepository } from "../../developer-profile/domain/repository";
import type { OrganizationRepository } from "../../organization/domain/repository";

export interface HubRepositories {
  organizations: OrganizationRepository;
  developerProfiles: DeveloperProfileRepository;
  audits: AuditRepository;
}

export interface HubTransaction {
  run<T>(operation: (repositories: HubRepositories) => Promise<T>): Promise<T>;
}
