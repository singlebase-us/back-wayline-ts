import type { AuditEvent } from "../../audit/domain/audit-event";
import type { AuditRepository } from "../../audit/domain/repository";
import type { DeveloperProfile } from "../../developer-profile/domain/developer-profile";
import type {
  DeveloperProfileListQuery,
  DeveloperProfileRepository,
} from "../../developer-profile/domain/repository";
import type { Organization, OrganizationMembership } from "../../organization/domain/organization";
import type {
  OrganizationForUser,
  OrganizationListQuery,
  OrganizationRepository,
  SoftDeleteOrganizationResult,
} from "../../organization/domain/repository";
import type { PageCursor } from "../domain/pagination";
import type { HubRepositories, HubTransaction } from "../app/transaction";

interface HubState {
  organizations: Organization[];
  memberships: OrganizationMembership[];
  developerProfiles: DeveloperProfile[];
  auditEvents: AuditEvent[];
}

export class InMemoryHubTransaction implements HubTransaction {
  private state: HubState = {
    organizations: [],
    memberships: [],
    developerProfiles: [],
    auditEvents: [],
  };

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

class InMemoryOrganizationRepository implements OrganizationRepository {
  constructor(private readonly state: HubState) {}

  async createOrganization(organization: Organization): Promise<void> {
    this.state.organizations.push(structuredClone(organization));
  }

  async createMembership(membership: OrganizationMembership): Promise<void> {
    const duplicate = this.state.memberships.some(
      (candidate) =>
        !candidate.isDeleted &&
        candidate.organizationId === membership.organizationId &&
        (candidate.hubUserId === membership.hubUserId ||
          (candidate.role === "owner" && membership.role === "owner")),
    );
    if (duplicate) throw new Error("organization membership conflict");
    this.state.memberships.push(structuredClone(membership));
  }

  async findById(id: string, includeDeleted = false): Promise<Organization | null> {
    const organization = this.state.organizations.find(
      (candidate) => candidate.id === id && (includeDeleted || !candidate.isDeleted),
    );
    return organization ? structuredClone(organization) : null;
  }

  async findMembership(
    organizationId: string,
    hubUserId: string,
  ): Promise<OrganizationMembership | null> {
    const membership = this.state.memberships.find(
      (candidate) =>
        candidate.organizationId === organizationId &&
        candidate.hubUserId === hubUserId &&
        !candidate.isDeleted,
    );
    return membership ? structuredClone(membership) : null;
  }

  async listForUser(userId: string, query: OrganizationListQuery): Promise<OrganizationForUser[]> {
    return this.state.memberships
      .filter((membership) => membership.hubUserId === userId && !membership.isDeleted)
      .flatMap((membership) => {
        const organization = this.state.organizations.find(
          (candidate) =>
            candidate.id === membership.organizationId &&
            !candidate.isDeleted &&
            (!query.status || candidate.status === query.status) &&
            beforeCursor(candidate, query.cursor),
        );
        return organization
          ? [{ organization: structuredClone(organization), role: membership.role }]
          : [];
      })
      .sort((left, right) => comparePage(left.organization, right.organization))
      .slice(0, query.limit);
  }

  async listAll(query: OrganizationListQuery): Promise<Organization[]> {
    return this.state.organizations
      .filter(
        (organization) =>
          !organization.isDeleted &&
          (!query.status || organization.status === query.status) &&
          (!query.ownerHubUserId || organization.ownerHubUserId === query.ownerHubUserId) &&
          beforeCursor(organization, query.cursor),
      )
      .sort(comparePage)
      .slice(0, query.limit)
      .map((organization) => structuredClone(organization));
  }

  async update(
    id: string,
    patch: Partial<Pick<Organization, "name" | "status">>,
    updatedAt: Date,
  ): Promise<Organization | null> {
    const organization = this.state.organizations.find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    if (!organization) return null;
    Object.assign(organization, patch, { updatedAt });
    return structuredClone(organization);
  }

  async softDelete(id: string, updatedAt: Date): Promise<SoftDeleteOrganizationResult | null> {
    const organization = this.state.organizations.find((candidate) => candidate.id === id);
    if (!organization) return null;
    if (organization.isDeleted) {
      return { organization: structuredClone(organization), changed: false };
    }
    organization.isDeleted = true;
    organization.updatedAt = updatedAt;
    return { organization: structuredClone(organization), changed: true };
  }
}

class InMemoryDeveloperProfileRepository implements DeveloperProfileRepository {
  constructor(private readonly state: HubState) {}

  async create(profile: DeveloperProfile): Promise<void> {
    this.state.developerProfiles.push(structuredClone(profile));
  }

  async findById(id: string): Promise<DeveloperProfile | null> {
    const profile = this.state.developerProfiles.find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    return profile ? structuredClone(profile) : null;
  }

  async list(query: DeveloperProfileListQuery): Promise<DeveloperProfile[]> {
    return this.state.developerProfiles
      .filter((profile) => !profile.isDeleted && beforeCursor(profile, query.cursor))
      .sort(comparePage)
      .slice(0, query.limit)
      .map((profile) => structuredClone(profile));
  }

  async update(
    id: string,
    patch: Partial<
      Pick<DeveloperProfile, "name" | "avatarUrl" | "bio" | "technologyStack" | "strengths">
    >,
    updatedAt: Date,
  ): Promise<DeveloperProfile | null> {
    const profile = this.state.developerProfiles.find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    if (!profile) return null;
    Object.assign(profile, patch, { updatedAt });
    return structuredClone(profile);
  }
}

class InMemoryAuditRepository implements AuditRepository {
  constructor(private readonly state: HubState) {}

  async append(event: AuditEvent): Promise<void> {
    this.state.auditEvents.push(structuredClone(event));
  }
}

function beforeCursor(
  value: { createdAt: Date; id: string },
  cursor: PageCursor | undefined,
): boolean {
  if (!cursor) return true;
  const timeComparison = value.createdAt.getTime() - cursor.createdAt.getTime();
  return timeComparison < 0 || (timeComparison === 0 && value.id < cursor.id);
}

function comparePage(
  left: { createdAt: Date; id: string },
  right: { createdAt: Date; id: string },
): number {
  const timeComparison = right.createdAt.getTime() - left.createdAt.getTime();
  return timeComparison || right.id.localeCompare(left.id);
}
