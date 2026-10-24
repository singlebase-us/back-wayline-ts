import { z } from "zod";
import { pageQuerySchema, type Page } from "@wayline/common/pagination";
import {
  invitationDeliveryStatuses,
  invitationEmailMaxLength,
  invitationRoles,
  invitationStatuses,
  type InvitationStatus,
  type OrganizationInvitation,
} from "../domain/invitation";
import { organizationRoles, type OrganizationMembership } from "../domain/organization";

const invitationTokenShape = z.string().min(32).max(64);

export const invitationStatusSchema = z.enum(invitationStatuses);
export const invitationPathSchema = z.object({ id: z.uuid(), invitationId: z.uuid() });

export const createOrganizationInvitationRequestSchema = z
  .object({ email: z.string().min(3).max(invitationEmailMaxLength) })
  .strict()
  .meta({ id: "CreateOrganizationInvitationRequest" });

export const listOrganizationInvitationsQuerySchema = pageQuerySchema
  .extend({ status: invitationStatusSchema.optional() })
  .meta({ id: "ListOrganizationInvitationsQuery" });

export const listOrganizationMembersQuerySchema = pageQuerySchema
  .extend({ role: z.enum(organizationRoles).optional() })
  .meta({ id: "ListOrganizationMembersQuery" });

export const organizationInvitationSchema = z
  .object({
    id: z.uuid(),
    organization_id: z.uuid(),
    /** 脱敏投递地址；接受后为 null。 */
    email: z.string().nullable(),
    role: z.enum(invitationRoles),
    status: invitationStatusSchema,
    delivery_status: z.enum(invitationDeliveryStatuses),
    delivery_attempts: z.number().int(),
    invited_by_hub_user_id: z.uuid(),
    accepted_by_hub_user_id: z.uuid().nullable(),
    /** 跨服务补全的展示名；用户服务不可用时为 null，届时 UI 只能按加入时间指代。 */
    invited_by_username: z.string().nullable(),
    accepted_by_username: z.string().nullable(),
    expires_at: z.iso.datetime({ offset: true }),
    sent_at: z.iso.datetime({ offset: true }).nullable(),
    first_opened_at: z.iso.datetime({ offset: true }).nullable(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "OrganizationInvitationView" });

/**
 * 创建/重发的 201 响应专用视图：一次性把明文 token 交给创建者，供其复制邀请链接。
 * 列表、预览、接受、审计与日志均不得出现该字段。
 */
export const createdOrganizationInvitationSchema = organizationInvitationSchema
  .extend({ invite_token: invitationTokenShape })
  .meta({ id: "CreatedOrganizationInvitationView" });

export const organizationMemberSchema = z
  .object({
    membership_id: z.uuid(),
    hub_user_id: z.uuid(),
    /** 成员展示名；与 hub_user_id 同源，缺失时 UI 不得退化成渲染 UUID。 */
    username: z.string().nullable(),
    role: z.enum(organizationRoles),
    joined_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "OrganizationMemberView" });

/** 匿名预览：token 走 query，避免进入记录 pathname 的访问日志。 */
export const previewInvitationQuerySchema = z
  .object({ token: invitationTokenShape })
  .meta({ id: "PreviewInvitationQuery" });

export const acceptInvitationRequestSchema = z
  .object({ token: invitationTokenShape })
  .strict()
  .meta({ id: "AcceptInvitationRequest" });

export const invitationPreviewSchema = z
  .object({
    organization_name: z.string(),
    status: invitationStatusSchema,
    expires_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "InvitationPreviewView" });

export const acceptedInvitationSchema = z
  .object({
    organization_id: z.uuid(),
    organization_name: z.string(),
    membership: organizationMemberSchema,
  })
  .meta({ id: "AcceptedInvitationView" });

export const revokedInvitationSchema = z
  .object({ id: z.uuid(), status: invitationStatusSchema })
  .meta({ id: "RevokedInvitationView" });

export type CreateOrganizationInvitationRequest = z.output<
  typeof createOrganizationInvitationRequestSchema
>;
export type RevokedInvitationResult = z.output<typeof revokedInvitationSchema>;
export type ListOrganizationInvitationsRequest = z.output<
  typeof listOrganizationInvitationsQuerySchema
>;
export type ListOrganizationMembersRequest = z.output<typeof listOrganizationMembersQuerySchema>;
export type OrganizationInvitationView = z.output<typeof organizationInvitationSchema>;
export type CreatedOrganizationInvitationView = z.output<
  typeof createdOrganizationInvitationSchema
>;
export type OrganizationMemberView = z.output<typeof organizationMemberSchema>;
export type InvitationPreviewView = z.output<typeof invitationPreviewSchema>;
export type AcceptedInvitationView = z.output<typeof acceptedInvitationSchema>;

export interface InvitationPreviewResult {
  organizationName: string;
  status: InvitationStatus;
  expiresAt: Date;
}

/** 创建/重发的结果：明文 token 只在这条链路上存在，落库的仍是摘要。 */
export interface CreatedInvitationResult {
  invitation: OrganizationInvitation;
  inviteToken: string;
}

export interface InvitationAcceptanceResult {
  organizationId: string;
  organizationName: string;
  membership: OrganizationMembership;
}

/** 列表项 = 领域实体 + 本次补全的展示名；补不到时留 null，绝不返回邮箱。 */
export interface OrganizationInvitationListItem {
  invitation: OrganizationInvitation;
  invitedByUsername: string | null;
  acceptedByUsername: string | null;
}

export interface OrganizationMemberListItem {
  membership: OrganizationMembership;
  username: string | null;
}

export type InvitationPage = Page<OrganizationInvitationListItem>;
export type OrganizationMemberPage = Page<OrganizationMemberListItem>;
