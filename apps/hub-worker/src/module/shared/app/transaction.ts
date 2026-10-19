import type { AuditRepository } from "../../audit/domain/repository";
import type { DeveloperProfileRepository } from "../../developer-profile/domain/repository";
import type { OrganizationRepository } from "../../organization/domain/repository";

interface Transaction<Repositories> {
  run<T>(operation: (repositories: Repositories) => Promise<T>): Promise<T>;
}

interface AuditedRepositories {
  audits: AuditRepository;
}

export interface OrganizationRepositories extends AuditedRepositories {
  organizations: OrganizationRepository;
}

export interface DeveloperProfileRepositories extends AuditedRepositories {
  developerProfiles: DeveloperProfileRepository;
}

export type HubRepositories = OrganizationRepositories & DeveloperProfileRepositories;

export type OrganizationTransaction = Transaction<OrganizationRepositories>;
export type DeveloperProfileTransaction = Transaction<DeveloperProfileRepositories>;
export type HubTransaction = Transaction<HubRepositories>;
