import type {
  AcceptedInvitationView,
  CreatedInvitationResult,
  CreatedOrganizationInvitationView,
  InvitationAcceptanceResult,
  InvitationPreviewResult,
  InvitationPreviewView,
  OrganizationInvitationListItem,
  OrganizationInvitationView,
  OrganizationMemberListItem,
  OrganizationMemberView,
} from "../app/invitation-dto";
import { maskInvitationEmail, type OrganizationInvitation } from "../domain/invitation";

export function presentInvitation(
  invitation: OrganizationInvitation,
  names?: Pick<OrganizationInvitationListItem, "invitedByUsername" | "acceptedByUsername">,
): OrganizationInvitationView {
  return {
    id: invitation.id,
    organization_id: invitation.organizationId,
    email: maskInvitationEmail(invitation.email),
    role: invitation.role,
    status: invitation.status,
    delivery_status: invitation.deliveryStatus,
    delivery_attempts: invitation.deliveryAttempts,
    invited_by_hub_user_id: invitation.invitedBy,
    accepted_by_hub_user_id: invitation.acceptedBy,
    invited_by_username: names?.invitedByUsername ?? null,
    accepted_by_username: names?.acceptedByUsername ?? null,
    expires_at: invitation.expiresAt.toISOString(),
    sent_at: invitation.sentAt?.toISOString() ?? null,
    first_opened_at: invitation.firstOpenedAt?.toISOString() ?? null,
    created_at: invitation.createdAt.toISOString(),
    updated_at: invitation.updatedAt.toISOString(),
  };
}

/**
 * 201 响应专用视图：明文 token 只在这里附加，其余 presenter 一律脱敏。
 * 邀请链接由前端用本次响应拼接，hub 不感知部署 origin。
 */
export function presentCreatedInvitation(
  result: CreatedInvitationResult,
): CreatedOrganizationInvitationView {
  return {
    ...presentInvitation(result.invitation),
    invite_token: result.inviteToken,
  };
}

export function presentMember(member: OrganizationMemberListItem): OrganizationMemberView {
  return {
    membership_id: member.membership.id,
    hub_user_id: member.membership.hubUserId,
    username: member.username,
    role: member.membership.role,
    joined_at: member.membership.createdAt.toISOString(),
  };
}

export function presentInvitationPreview(preview: InvitationPreviewResult): InvitationPreviewView {
  return {
    organization_name: preview.organizationName,
    status: preview.status,
    expires_at: preview.expiresAt.toISOString(),
  };
}

export function presentAcceptance(result: InvitationAcceptanceResult): AcceptedInvitationView {
  return {
    organization_id: result.organizationId,
    organization_name: result.organizationName,
    // 接受者就是调用者本人，前端已有资料，不再为这一行跨服务取名。
    membership: presentMember({ membership: result.membership, username: null }),
  };
}
