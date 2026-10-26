import type { PageCursor } from "@wayline/common/pagination";
import type {
  InvitationAcceptance,
  InvitationDeliveryStatus,
  InvitationStatus,
  OrganizationInvitation,
} from "./invitation";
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
  listMembers(
    organizationId: string,
    query: OrganizationMemberListQuery,
  ): Promise<OrganizationMembership[]>;
  listForUser(userId: string, query: OrganizationListQuery): Promise<OrganizationForUser[]>;
  listAll(query: OrganizationListQuery): Promise<Organization[]>;
  update(
    id: string,
    patch: Partial<Pick<Organization, "name" | "status">>,
    updatedAt: Date,
  ): Promise<Organization | null>;
  softDelete(id: string, updatedAt: Date): Promise<SoftDeleteOrganizationResult | null>;
}

export interface OrganizationMemberListQuery {
  limit: number;
  cursor?: PageCursor;
  role?: OrganizationRole;
}

export interface InvitationListQuery {
  limit: number;
  cursor?: PageCursor;
  status?: InvitationStatus;
  /** 邀请对创建者以外的人不可见，列表必须下推到 SQL 才能保住游标分页。 */
  invitedBy?: string;
}

export interface InvitationRepository {
  create(invitation: OrganizationInvitation): Promise<void>;
  findById(id: string): Promise<OrganizationInvitation | null>;
  findByTokenHash(tokenHash: string): Promise<OrganizationInvitation | null>;
  findPendingByEmail(organizationId: string, email: string): Promise<OrganizationInvitation | null>;
  list(organizationId: string, query: InvitationListQuery): Promise<OrganizationInvitation[]>;
  countCreatedSince(organizationId: string, since: Date, invitedBy?: string): Promise<number>;
  /** 仅当邀请仍处于 pending 时消费，返回 null 表示已被并发接受或状态已变。 */
  accept(id: string, patch: InvitationAcceptance["patch"]): Promise<OrganizationInvitation | null>;
  revoke(id: string, updatedAt: Date): Promise<OrganizationInvitation | null>;
  markExpired(id: string, updatedAt: Date): Promise<void>;
  markOpened(id: string, openedAt: Date): Promise<void>;
  /** 记录一次投递结果，返回刷新后的行，供调用方直接回给客户端。 */
  recordDelivery(
    id: string,
    deliveryStatus: InvitationDeliveryStatus,
    sentAt: Date | null,
    updatedAt: Date,
  ): Promise<OrganizationInvitation | null>;
}
