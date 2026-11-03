/* eslint-disable @typescript-eslint/unbound-method -- service methods are Vitest mocks */
import { ActorType } from "@wayline/common/identity";
import { MockFetcher, mockPort, transactionWith } from "@wayline/testing";
import { describe, expect, it, vi } from "vitest";
import type { DeveloperProfile } from "../../module/developer-profile/domain/developer-profile";
import type { AvatarStorage } from "../../module/developer-profile/domain/avatar-storage";
import type { AuditRepository } from "../../module/audit/domain/repository";
import type { InvitationEmailSender } from "../../module/organization/domain/email-delivery";
import { HttpUserDirectory } from "../../module/organization/infra/http-user-directory";
import type {
  InvitationRepository,
  OrganizationRepository,
} from "../../module/organization/domain/repository";
import type { HubRepositories } from "../database/hub-repositories";
import type { DeveloperProfileService } from "../../module/developer-profile/service/developer-profile-service";
import type { DeliveryRequestService } from "../../module/delivery-request/service/delivery-request-service";
import type { DeliveryRequestContextQuery } from "../../module/delivery-request/service/delivery-request-context-query";
import type { Organization } from "../../module/organization/domain/organization";
import type {
  OrganizationMembership,
  OrganizationRole,
} from "../../module/organization/domain/organization";
import type { OrganizationInvitation } from "../../module/organization/domain/invitation";
import { organizationErrors } from "../../module/organization/domain/error";
import type { OrganizationService } from "../../module/organization/service/organization-service";
import type { InvitationService } from "../../module/organization/service/invitation-service";
import type { WorkflowService } from "../../module/delivery-request/service/workflow-service";
import type { TaskGraphService } from "../../module/task-graph/service/task-graph-service";
import type { TaskExecutionService } from "../../module/task-execution/service/task-execution-service";
import type { TaskDiscussionService } from "../../module/task-discussion/service/task-discussion-service";
import type { ServicePointService } from "../../module/service-point/service/service-point-service";
import { createHubApp, type HubServices } from "./app";

const ownerId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const adminId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const organizationId = "33333333-3333-4333-8333-333333333333";
const profileId = "44444444-4444-4444-8444-444444444444";
const invitationId = "55555555-5555-4555-8555-555555555555";
const invitationToken = "0123456789abcdef0123456789abcdef";
const membershipId = "66666666-6666-4666-8666-666666666666";
const now = new Date("2026-10-20T08:00:00.000Z");

describe("hub worker", () => {
  it("provides live and ready health checks", async () => {
    let pings = 0;
    const { app } = fixture({ check: async () => void (pings += 1) });

    expect((await app.request("http://hub/healthz")).status).toBe(200);
    expect((await app.request("http://hub/readyz")).status).toBe(200);
    expect(pings).toBe(1);
  });

  it("reports readiness failure without making liveness fail", async () => {
    const { app } = fixture({ check: () => Promise.reject(new Error("database unavailable")) });

    expect((await app.request("http://hub/healthz")).status).toBe(200);
    expect((await app.request("http://hub/readyz")).status).toBe(503);
  });

  it("rejects invalid or conflicting trusted actor headers before calling a service", async () => {
    const { app, services } = fixture();
    vi.mocked(services.organizations.list).mockRejectedValue(
      organizationErrors.authenticationRequired,
    );
    const invalid = await app.request("http://hub/api/v1/organizations", {
      headers: { "X-User-ID": "not-a-uuid" },
    });
    const conflicting = await app.request("http://hub/api/v1/organizations", {
      headers: { "X-User-ID": ownerId, "X-Admin-ID": adminId },
    });

    expect(invalid.status).toBe(401);
    expect(conflicting.status).toBe(403);
    expect(services.organizations.list).toHaveBeenCalledTimes(1);
    expect(services.organizations.list).toHaveBeenCalledWith(null, { limit: 20 });
  });

  it("enforces per-route CLI access declarations before calling a service", async () => {
    const { app, services } = fixture();
    vi.mocked(services.taskGraphs.getGraph).mockResolvedValue(
      {} as Awaited<ReturnType<TaskGraphService["getGraph"]>>,
    );
    const cli = {
      "X-User-ID": ownerId,
      "X-Auth-Client-ID": "wayline-cli",
      "X-Auth-Session-ID": "3a372ce7-8b2a-4074-bc85-67c66d261f62",
    };
    const requestPath = `http://hub/api/v1/delivery-requests/${organizationId}`;

    const lease = await app.request(`${requestPath}/edit-lease`, { method: "POST", headers: cli });
    const members = await app.request(`http://hub/api/v1/organizations/${organizationId}/members`, {
      headers: cli,
    });
    for (const response of [lease, members]) {
      expect(response.status).toBe(403);
      expect(await response.json<{ code: number }>()).toMatchObject({ code: 420008 });
    }
    expect(services.workflow.acquireLease).not.toHaveBeenCalled();
    expect(services.organizations.listMembers).not.toHaveBeenCalled();

    // organization_id is an optional precondition for every client, never a CLI-only requirement.
    const graph = await app.request(`${requestPath}/task-graph`, { headers: cli });
    expect(graph.status).toBe(200);
    expect(services.taskGraphs.getGraph).toHaveBeenCalledTimes(1);
  });

  it("keeps user and admin organization routes separate", async () => {
    const { app, services } = fixture();
    const organization = organizationRecord();
    vi.mocked(services.organizations.create).mockResolvedValue({
      organization,
      currentUserRole: "owner",
    });
    vi.mocked(services.organizations.list).mockResolvedValue({
      items: [{ organization }],
      nextCursor: null,
    });
    vi.mocked(services.organizations.softDelete).mockResolvedValue({ id: organizationId });

    const created = await app.request(
      "http://hub/api/v1/organizations",
      jsonRequest("POST", { "X-User-ID": ownerId }, { name: "Studio" }),
    );
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      data: { id: organizationId, current_user_role: "owner" },
    });

    expect(
      (
        await app.request("http://hub/api/v1/admin/organizations", {
          headers: { "X-User-ID": ownerId },
        })
      ).status,
    ).toBe(403);

    const adminList = await app.request("http://hub/api/v1/admin/organizations", {
      headers: { "X-Admin-ID": adminId },
    });
    expect(adminList.status).toBe(200);
    expect(await adminList.json()).toMatchObject({ data: { items: [{ id: organizationId }] } });

    const deleted = await app.request(
      `http://hub/api/v1/admin/organizations/${organizationId}`,
      jsonRequest("DELETE", { "X-Admin-ID": adminId }),
    );
    expect(deleted.status).toBe(200);
  });

  it("lists members for owners and collaborators over HTTP", async () => {
    const { app, services } = fixture();
    vi.mocked(services.organizations.listMembers).mockResolvedValue({
      items: [
        { membership: membershipRecord(ownerId, "owner"), username: "owner-name" },
        { membership: membershipRecord(otherUserId, "collaborator"), username: null },
      ],
      nextCursor: null,
    });

    const listed = await app.request(
      `http://hub/api/v1/organizations/${organizationId}/members?limit=2`,
      { headers: { "X-User-ID": otherUserId } },
    );

    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({
      data: {
        items: [
          { role: "owner", username: "owner-name" },
          { hub_user_id: otherUserId, role: "collaborator", username: null },
        ],
        next_cursor: null,
      },
    });
    expect(services.organizations.listMembers).toHaveBeenCalledWith(
      { type: ActorType.HubUser, id: otherUserId },
      organizationId,
      { limit: 2 },
    );

    vi.mocked(services.organizations.listMembers).mockRejectedValue(
      organizationErrors.authenticationRequired,
    );
    expect(
      (await app.request(`http://hub/api/v1/organizations/${organizationId}/members`)).status,
    ).toBe(401);
  });

  it("hands the invitation token to its creator once and never leaks the raw email", async () => {
    const { app, services } = fixture();
    vi.mocked(services.invitations.create).mockResolvedValue({
      invitation: invitationRecord(),
      inviteToken: invitationToken,
    });
    vi.mocked(services.invitations.resend).mockResolvedValue({
      invitation: invitationRecord(),
      inviteToken: invitationToken,
    });
    vi.mocked(services.invitations.revoke).mockResolvedValue({
      id: invitationId,
      status: "revoked",
    });
    vi.mocked(services.invitations.preview).mockResolvedValue({
      organizationName: "Studio",
      status: "pending",
      expiresAt: new Date("2026-10-26T08:00:00.000Z"),
    });
    vi.mocked(services.invitations.accept).mockResolvedValue({
      organizationId,
      organizationName: "Studio",
      membership: membershipRecord(otherUserId, "collaborator"),
    });

    const created = await app.request(
      `http://hub/api/v1/organizations/${organizationId}/invitations`,
      jsonRequest("POST", { "X-User-ID": ownerId }, { email: "alex@corp.com" }),
    );
    expect(created.status).toBe(201);
    const createdBody = await created.json<{ data: Record<string, unknown> }>();
    expect(createdBody.data).toMatchObject({
      id: invitationId,
      email: "a***@corp.com",
      status: "pending",
      role: "collaborator",
      delivery_status: "queued",
    });
    expect(createdBody.data).not.toHaveProperty("token_hash");
    expect(createdBody.data).not.toHaveProperty("token");
    expect(createdBody.data).toMatchObject({ invite_token: invitationToken });

    vi.mocked(services.invitations.list).mockResolvedValue({
      items: [
        {
          invitation: invitationRecord(),
          invitedByUsername: "owner-name",
          acceptedByUsername: null,
        },
      ],
      nextCursor: "next",
    });
    const invitationList = await app.request(
      `http://hub/api/v1/organizations/${organizationId}/invitations?status=pending`,
      { headers: { "X-User-ID": ownerId } },
    );
    expect(invitationList.status).toBe(200);
    const listBody = await invitationList.json();
    expect(listBody).toMatchObject({
      data: {
        items: [{ id: invitationId, email: "a***@corp.com", invited_by_username: "owner-name" }],
        next_cursor: "next",
      },
    });
    // 列表里任何字段都不该带出邀请码。
    expect(JSON.stringify(listBody)).not.toContain(invitationToken);
    expect(services.invitations.list).toHaveBeenCalledWith(
      { type: ActorType.HubUser, id: ownerId },
      organizationId,
      { limit: 20, status: "pending" },
    );

    // 预览必须匿名可用：邮件安全网关会在用户点击前预取链接。
    const preview = await app.request(`http://hub/api/v1/invitations?token=${invitationToken}`);
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({
      data: { organization_name: "Studio", status: "pending" },
    });
    expect(services.invitations.preview).toHaveBeenCalledWith(invitationToken);
    expect((await app.request("http://hub/api/v1/invitations?token=too-short")).status).toBe(400);

    const accepted = await app.request(
      "http://hub/api/v1/invitations/accept",
      jsonRequest("POST", { "X-User-ID": otherUserId }, { token: invitationToken }),
    );
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({
      data: {
        organization_id: organizationId,
        membership: { hub_user_id: otherUserId, role: "collaborator" },
      },
    });
    expect(services.invitations.accept).toHaveBeenCalledWith(
      { type: ActorType.HubUser, id: otherUserId },
      invitationToken,
      expect.any(String),
    );

    const revoked = await app.request(
      `http://hub/api/v1/organizations/${organizationId}/invitations/${invitationId}`,
      jsonRequest("DELETE", { "X-User-ID": ownerId }),
    );
    expect(revoked.status).toBe(200);
    expect(await revoked.json()).toMatchObject({
      data: { id: invitationId, status: "revoked" },
    });

    const resent = await app.request(
      `http://hub/api/v1/organizations/${organizationId}/invitations/${invitationId}/resend`,
      jsonRequest("POST", { "X-User-ID": ownerId }),
    );
    expect(resent.status).toBe(201);
    expect(await resent.json()).toMatchObject({
      data: { id: invitationId, email: "a***@corp.com", invite_token: invitationToken },
    });
  });

  it.each(["alex@corp.com", " Alex@Corp.com "])(
    "rejects an invitation to the caller's own email: %s",
    async (email) => {
      const invitations = mockPort<InvitationRepository>({
        countCreatedSince: async () => 0,
        findPendingByEmail: async () => null,
      });
      const audits = mockPort<AuditRepository>();
      const emailSender = mockPort<InvitationEmailSender>();
      const userDirectory = new HttpUserDirectory(
        new MockFetcher(() =>
          Response.json({
            code: 0,
            data: { id: ownerId, username: "alex", email: "alex@corp.com", avatar_uri: null },
          }),
        ),
        "http://user:8080",
      );
      const app = createHubApp({
        readiness: { check: async () => undefined },
        transaction: transactionWith(
          mockPort<HubRepositories>({
            organizations: mockPort<OrganizationRepository>({
              findById: async () => organizationRecord(),
              findMembership: async () => membershipRecord(ownerId, "owner"),
            }),
            invitations,
            audits,
          }),
        ),
        avatarStorage: mockPort<AvatarStorage>(),
        emailSender,
        userDirectory,
      });

      const response = await app.request(
        `http://hub/api/v1/organizations/${organizationId}/invitations`,
        jsonRequest("POST", { "X-User-ID": ownerId }, { email }),
      );

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        code: 422006,
        message: "cannot invite yourself",
      });
      expect(invitations.create).not.toHaveBeenCalled();
      expect(audits.append).not.toHaveBeenCalled();
      expect(emailSender.deliver).not.toHaveBeenCalled();
    },
  );

  it("feeds an infrastructure email sender into the invitation service", async () => {
    const repositories = mockPort<HubRepositories>({
      audits: mockPort<AuditRepository>(),
      organizations: mockPort<OrganizationRepository>({
        findById: async () => organizationRecord(),
        findMembership: async () => membershipRecord(ownerId, "owner"),
      }),
      invitations: mockPort<InvitationRepository>({
        countCreatedSince: async () => 0,
        findPendingByEmail: async () => null,
        create: async () => undefined,
        recordDelivery: async (_id, deliveryStatus, sentAt) =>
          invitationRecord({ deliveryStatus, sentAt }),
      }),
    });
    const deliver = vi.fn(async (): Promise<"sent"> => "sent");
    const emailSender = mockPort<InvitationEmailSender>({ deliver });
    const app = createHubApp({
      readiness: { check: async () => undefined },
      transaction: transactionWith(repositories),
      avatarStorage: mockPort<AvatarStorage>(),
      emailSender,
      userDirectory: {
        getEmail: async () => "owner@corp.com",
        lookup: async () => new Map(),
      },
    });

    const created = await app.request(
      `http://hub/api/v1/organizations/${organizationId}/invitations`,
      jsonRequest("POST", { "X-User-ID": ownerId }, { email: "alex@corp.com" }),
    );

    expect(created.status).toBe(201);
    expect(emailSender.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationName: "Studio",
        recipientEmail: "alex@corp.com",
        invitedByName: null,
      }),
    );
    expect(await created.json()).toMatchObject({
      data: { email: "a***@corp.com", delivery_status: "sent" },
    });
  });

  it("maps developer profile service results without exposing legacy avatar_url", async () => {
    const { app, services } = fixture();
    const profile = profileRecord();
    vi.mocked(services.developerProfiles.create).mockResolvedValue(profile);
    vi.mocked(services.developerProfiles.list).mockResolvedValue({
      items: [profile],
      nextCursor: null,
    });
    vi.mocked(services.developerProfiles.batchGet).mockResolvedValue([profile]);

    const created = await app.request(
      "http://hub/api/v1/admin/developer-profiles",
      jsonRequest("POST", { "X-Admin-ID": adminId }, { name: "Alex" }),
    );
    expect(created.status).toBe(201);

    const list = await app.request("http://hub/api/v1/developer-profiles", {
      headers: { "X-User-ID": ownerId },
    });
    const listBody = await list.json<{
      data: { items: Array<{ avatar_uri: string | null; avatar_url?: string }> };
    }>();
    expect(listBody.data.items[0]).toMatchObject({ avatar_uri: profile.avatarUrl });
    expect(listBody.data.items[0]).not.toHaveProperty("avatar_url");

    const batch = await app.request(
      "http://hub/api/v1/developer-profiles/batch",
      jsonRequest("POST", { "X-User-ID": otherUserId }, { ids: [profileId] }),
    );
    expect(batch.status).toBe(200);
    expect(await batch.json()).toMatchObject({ data: { items: [{ id: profileId }] } });

    const adminBatch = await app.request(
      "http://hub/api/v1/developer-profiles/batch",
      jsonRequest("POST", { "X-Admin-ID": adminId }, { ids: [profileId] }),
    );
    expect(adminBatch.status).toBe(200);
    expect(services.developerProfiles.batchGet).toHaveBeenLastCalledWith(
      { type: ActorType.AdminUser, id: adminId },
      { ids: [profileId] },
    );
  });

  it("allows only admins to create comments attributed to developer profiles", async () => {
    const { app, services } = fixture();
    const deliveryRequestId = "55555555-5555-4555-8555-555555555555";
    vi.mocked(services.taskDiscussions.createComment).mockResolvedValue({
      nodeRef: "n_TASK001",
      comment: {
        id: "66666666-6666-4666-8666-666666666666",
        taskNodeId: "77777777-7777-4777-8777-777777777777",
        developerProfileId: profileId,
        content: "Implemented by Alex",
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      },
    });

    const userCreate = await app.request(
      `http://hub/api/v1/delivery-requests/${deliveryRequestId}/task-graph/nodes/n_TASK001/comments`,
      jsonRequest(
        "POST",
        { "X-User-ID": ownerId },
        { developer_profile_id: profileId, content: "Implemented by Alex" },
      ),
    );
    expect(userCreate.status).toBe(404);

    const adminCreate = await app.request(
      `http://hub/api/v1/admin/delivery-requests/${deliveryRequestId}/task-graph/nodes/n_TASK001/comments`,
      jsonRequest(
        "POST",
        { "X-Admin-ID": adminId },
        { developer_profile_id: profileId, content: "Implemented by Alex" },
      ),
    );
    expect(adminCreate.status).toBe(201);
    expect(await adminCreate.json()).toMatchObject({
      data: { developer_profile_id: profileId, content: "Implemented by Alex" },
    });
    expect(services.taskDiscussions.createComment).toHaveBeenCalledWith(
      { type: ActorType.AdminUser, id: adminId },
      deliveryRequestId,
      "n_TASK001",
      { developer_profile_id: profileId, content: "Implemented by Alex" },
      expect.any(String),
    );
  });
});

function fixture(readiness: { check(): Promise<void> } = { check: async () => undefined }) {
  const services: HubServices = {
    organizations: mockPort<OrganizationService>(),
    invitations: mockPort<InvitationService>(),
    developerProfiles: mockPort<DeveloperProfileService>(),
    deliveryRequests: mockPort<DeliveryRequestService>(),
    deliveryRequestContext: mockPort<DeliveryRequestContextQuery>(),
    workflow: mockPort<WorkflowService>(),
    taskGraphs: mockPort<TaskGraphService>(),
    taskExecutions: mockPort<TaskExecutionService>(),
    taskDiscussions: mockPort<TaskDiscussionService>(),
    servicePoints: mockPort<ServicePointService>(),
  };
  return { services, app: createHubApp({ readiness, services }) };
}

function organizationRecord(): Organization {
  return {
    id: organizationId,
    ownerHubUserId: ownerId,
    name: "Studio",
    status: "active",
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

function membershipRecord(hubUserId: string, role: OrganizationRole): OrganizationMembership {
  return {
    id: membershipId,
    organizationId,
    hubUserId,
    role,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

function invitationRecord(overrides: Partial<OrganizationInvitation> = {}): OrganizationInvitation {
  return {
    id: invitationId,
    organizationId,
    role: "collaborator",
    email: "alex@corp.com",
    tokenHash: "a".repeat(64),
    status: "pending",
    invitedBy: ownerId,
    expiresAt: new Date("2026-10-26T08:00:00.000Z"),
    deliveryStatus: "queued",
    deliveryAttempts: 0,
    sentAt: null,
    firstOpenedAt: null,
    acceptedBy: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function profileRecord(): DeveloperProfile {
  return {
    id: profileId,
    name: "Alex",
    avatarUrl: "avatar/5d41402abc4b2a76b9719d911017c592.jpg",
    bio: "Backend engineer",
    technologyStack: "TypeScript",
    strengths: "APIs",
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

function jsonRequest(
  method: "POST" | "PATCH" | "DELETE",
  actorHeader: Record<string, string>,
  body?: unknown,
): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json", ...actorHeader },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}
