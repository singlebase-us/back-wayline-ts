/* eslint-disable @typescript-eslint/unbound-method -- service methods are Vitest mocks */
import { ActorType } from "@wayline/common/identity";
import { mockPort } from "@wayline/testing";
import { describe, expect, it, vi } from "vitest";
import type { DeveloperProfile } from "../../module/developer-profile/domain/developer-profile";
import type { DeveloperProfileService } from "../../module/developer-profile/service/developer-profile-service";
import type { DeliveryRequestService } from "../../module/delivery-request/service/delivery-request-service";
import type { DeliveryRequestContextQuery } from "../../module/delivery-request/service/delivery-request-context-query";
import type { Organization } from "../../module/organization/domain/organization";
import { organizationErrors } from "../../module/organization/domain/error";
import type { OrganizationService } from "../../module/organization/service/organization-service";
import type { WorkflowService } from "../../module/delivery-request/service/workflow-service";
import type { TaskGraphService } from "../../module/task-graph/service/task-graph-service";
import type { TaskExecutionService } from "../../module/task-execution/service/task-execution-service";
import type { TaskDiscussionService } from "../../module/task-discussion/service/task-discussion-service";
import { createHubApp, type HubServices } from "./app";

const ownerId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const adminId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const organizationId = "33333333-3333-4333-8333-333333333333";
const profileId = "44444444-4444-4444-8444-444444444444";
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
    developerProfiles: mockPort<DeveloperProfileService>(),
    deliveryRequests: mockPort<DeliveryRequestService>(),
    deliveryRequestContext: mockPort<DeliveryRequestContextQuery>(),
    workflow: mockPort<WorkflowService>(),
    taskGraphs: mockPort<TaskGraphService>(),
    taskExecutions: mockPort<TaskExecutionService>(),
    taskDiscussions: mockPort<TaskDiscussionService>(),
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
