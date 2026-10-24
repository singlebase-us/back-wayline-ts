import { describe, expect, it } from "vitest";
import {
  acceptInvitationRequestSchema,
  createOrganizationInvitationRequestSchema,
  createdOrganizationInvitationSchema,
  invitationPathSchema,
  listOrganizationInvitationsQuerySchema,
  listOrganizationMembersQuerySchema,
  organizationInvitationSchema,
  organizationMemberSchema,
  previewInvitationQuerySchema,
} from "./invitation-dto";

const invitationId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const organizationId = "b7c808f9-7979-4cb5-ac33-79b21c5befdb";

describe("invitation HTTP contracts", () => {
  it("accepts an opaque token through query or body only", () => {
    const token = "0123456789abcdef0123456789abcdef";
    expect(previewInvitationQuerySchema.parse({ token })).toEqual({ token });
    expect(acceptInvitationRequestSchema.parse({ token })).toEqual({ token });

    expect(previewInvitationQuerySchema.safeParse({ token: token.slice(0, 31) }).success).toBe(
      false,
    );
    expect(previewInvitationQuerySchema.safeParse({}).success).toBe(false);
    expect(acceptInvitationRequestSchema.safeParse({ token, email: "alex@corp.com" }).success).toBe(
      false,
    );
  });

  it("keeps the recipient email mandatory on creation and optional on views", () => {
    expect(createOrganizationInvitationRequestSchema.parse({ email: "alex@corp.com" })).toEqual({
      email: "alex@corp.com",
    });
    expect(createOrganizationInvitationRequestSchema.safeParse({}).success).toBe(false);
    expect(view({ email: null }).email).toBeNull();
  });

  it("exposes invitation state without leaking the token", () => {
    expect(Object.keys(organizationInvitationSchema.shape)).not.toContain("token_hash");
    expect(view()).toMatchObject({
      id: invitationId,
      organization_id: organizationId,
      email: "a***@corp.com",
      role: "collaborator",
      status: "pending",
      delivery_status: "queued",
    });
  });

  it("carries the one-time token exclusively on the created view", () => {
    const token = "0123456789abcdef0123456789abcdef";
    expect(Object.keys(createdOrganizationInvitationSchema.shape)).toContain("invite_token");
    expect(
      createdOrganizationInvitationSchema.parse({ ...view(), invite_token: token }),
    ).toHaveProperty("invite_token", token);
    expect(
      createdOrganizationInvitationSchema.safeParse({ ...view(), invite_token: "short" }).success,
    ).toBe(false);
    // 基础视图即使在内存里带着 token 也不会把它序列化出去。
    expect(
      organizationInvitationSchema.parse({ ...view(), invite_token: token }),
    ).not.toHaveProperty("invite_token");
  });

  it("narrows listings by status or role and applies pagination defaults", () => {
    expect(listOrganizationInvitationsQuerySchema.parse({ status: "pending" })).toEqual({
      limit: 20,
      status: "pending",
    });
    expect(listOrganizationMembersQuerySchema.parse({ role: "owner", limit: "5" })).toEqual({
      limit: 5,
      role: "owner",
    });
    expect(listOrganizationInvitationsQuerySchema.safeParse({ status: "cancelled" }).success).toBe(
      false,
    );
    expect(listOrganizationMembersQuerySchema.safeParse({ role: "admin" }).success).toBe(false);
  });

  it("requires both organization and invitation identifiers on sub-resource paths", () => {
    expect(invitationPathSchema.parse({ id: organizationId, invitationId })).toEqual({
      id: organizationId,
      invitationId,
    });
    expect(invitationPathSchema.safeParse({ id: organizationId }).success).toBe(false);
  });

  it("describes a member without membership internals", () => {
    expect(
      organizationMemberSchema.parse({
        membership_id: invitationId,
        hub_user_id: organizationId,
        username: "ada",
        role: "collaborator",
        joined_at: "2026-10-19T08:00:00.000Z",
      }),
    ).toMatchObject({ role: "collaborator", username: "ada" });
    expect(
      organizationMemberSchema.safeParse({
        membership_id: invitationId,
        hub_user_id: organizationId,
        username: "ada",
        role: "collaborator",
        joined_at: "not-a-date",
      }).success,
    ).toBe(false);
  });

  it("keeps display names optional so a degraded directory still serializes", () => {
    expect(view({ invited_by_username: null, accepted_by_username: null })).toMatchObject({
      invited_by_username: null,
      accepted_by_username: null,
    });
    expect(
      organizationInvitationSchema.safeParse({ ...view(), invited_by_username: 42 }).success,
    ).toBe(false);
    expect(
      organizationMemberSchema.parse({
        membership_id: invitationId,
        hub_user_id: organizationId,
        username: null,
        role: "collaborator",
        joined_at: "2026-10-19T08:00:00.000Z",
      }).username,
    ).toBeNull();
  });
});

function view(overrides: Record<string, unknown> = {}) {
  return organizationInvitationSchema.parse({
    id: invitationId,
    organization_id: organizationId,
    email: "a***@corp.com",
    role: "collaborator",
    status: "pending",
    delivery_status: "queued",
    delivery_attempts: 0,
    invited_by_hub_user_id: organizationId,
    accepted_by_hub_user_id: null,
    invited_by_username: "ada",
    accepted_by_username: null,
    expires_at: "2026-10-26T08:00:00.000Z",
    sent_at: null,
    first_opened_at: null,
    created_at: "2026-10-19T08:00:00.000Z",
    updated_at: "2026-10-19T08:00:00.000Z",
    ...overrides,
  });
}
