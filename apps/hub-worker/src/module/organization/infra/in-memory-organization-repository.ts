import { beforeCursor, comparePage, type HubState } from "../../shared/infra/in-memory-hub-state";
import type { Organization, OrganizationMembership } from "../domain/organization";
import type {
  OrganizationForUser,
  OrganizationListQuery,
  OrganizationRepository,
  SoftDeleteOrganizationResult,
} from "../domain/repository";

export class InMemoryOrganizationRepository implements OrganizationRepository {
  constructor(private readonly state: HubState) {}

  async createOrganization(organization: Organization): Promise<void> {
    this.state.organizations.push(structuredClone(organization));
    this.state.taskGroups.push({
      id: crypto.randomUUID(),
      organizationId: organization.id,
      name: null,
      isDefault: true,
      isDeleted: false,
      createdAt: organization.createdAt,
      updatedAt: organization.createdAt,
    });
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
