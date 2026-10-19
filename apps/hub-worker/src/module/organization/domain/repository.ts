import type { PageCursor } from "../../shared/domain/pagination";
import type {
  Organization,
  OrganizationMembership,
  OrganizationRole,
  OrganizationStatus,
} from "./organization";

export interface OrganizationListQuery {
  limit: number;
  cursor?: PageCursor;
  status?: OrganizationStatus;
  ownerHubUserId?: string;
}

export interface OrganizationForUser {
  organization: Organization;
  role: OrganizationRole;
}

export interface SoftDeleteOrganizationResult {
  organization: Organization;
  changed: boolean;
}

export interface OrganizationRepository {
  createOrganization(organization: Organization): Promise<void>;
  createMembership(membership: OrganizationMembership): Promise<void>;
  findById(id: string, includeDeleted?: boolean): Promise<Organization | null>;
  findMembership(organizationId: string, hubUserId: string): Promise<OrganizationMembership | null>;
  listForUser(userId: string, query: OrganizationListQuery): Promise<OrganizationForUser[]>;
  listAll(query: OrganizationListQuery): Promise<Organization[]>;
  update(
    id: string,
    patch: Partial<Pick<Organization, "name" | "status">>,
    updatedAt: Date,
  ): Promise<Organization | null>;
  softDelete(id: string, updatedAt: Date): Promise<SoftDeleteOrganizationResult | null>;
}
