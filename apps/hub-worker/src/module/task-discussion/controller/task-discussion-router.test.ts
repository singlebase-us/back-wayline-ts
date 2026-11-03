/* eslint-disable @typescript-eslint/unbound-method -- service methods are Vitest mocks */
import { describe, expect, it, vi } from "vitest";
import { mockPort } from "@wayline/testing";
import { createHubApp, type HubServices } from "../../../platform/bootstrap/app";
import type { DeliveryRequestService } from "../../delivery-request/service/delivery-request-service";
import type { WorkflowService } from "../../delivery-request/service/workflow-service";
import type { TaskGraphService } from "../../task-graph/service/task-graph-service";
import type { TaskExecutionService } from "../../task-execution/service/task-execution-service";
import type { OrganizationService } from "../../organization/service/organization-service";
import type { InvitationService } from "../../organization/service/invitation-service";
import type { DeveloperProfileService } from "../../developer-profile/service/developer-profile-service";
import type { DeliveryRequestContextQuery } from "../../delivery-request/service/delivery-request-context-query";
import type { ServicePointService } from "../../service-point/service/service-point-service";
import type { TaskDiscussionService } from "../service/task-discussion-service";

const requestId = "10000000-0000-4000-8000-000000000001";
const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const taskNodeId = "97ec17e5-71b9-49c6-82ce-9cdacfa9e20f";
const developerProfileId = "efc37172-8460-4b26-821f-b712d594a387";
const createdAt = new Date("2026-10-25T00:00:00.000Z");

function fixture() {
  const services: HubServices = {
    workflow: mockPort<WorkflowService>(),
    deliveryRequests: mockPort<DeliveryRequestService>(),
    deliveryRequestContext: mockPort<DeliveryRequestContextQuery>(),
    taskGraphs: mockPort<TaskGraphService>(),
    taskExecutions: mockPort<TaskExecutionService>(),
    taskDiscussions: mockPort<TaskDiscussionService>(),
    organizations: mockPort<OrganizationService>(),
    invitations: mockPort<InvitationService>(),
    developerProfiles: mockPort<DeveloperProfileService>(),
    servicePoints: mockPort<ServicePointService>(),
  };
  return {
    services,
    app: createHubApp({
      readiness: { check: async () => undefined },
      services,
      agentApiKey: "test-secret",
    }),
  };
}

const batch = {
  items: [
    {
      nodeRef: "n_TASK001",
      comments: [
        {
          taskNodeId,
          comment: {
            id: "33851ab2-5a7c-4b6e-9f9a-0d9b6bbcf001",
            taskNodeId,
            developerProfileId,
            content: "Implemented by Alex",
            isDeleted: false,
            createdAt,
            updatedAt: createdAt,
          },
          author: { id: developerProfileId, name: "Alex", avatarUrl: null },
        },
      ],
    },
  ],
};

describe("task discussion HTTP contracts", () => {
  it("parses comma separated node refs and embeds the comment author", async () => {
    const { app, services } = fixture();
    vi.mocked(services.taskDiscussions.listCommentsByNodes).mockResolvedValue(batch);

    const response = await app.request(
      `/api/v1/delivery-requests/${requestId}/task-graph/comments?node_refs=n_TASK001,n_SUMMARY`,
      { headers: { "X-User-ID": userId } },
    );

    expect(response.status).toBe(200);
    expect(services.taskDiscussions.listCommentsByNodes).toHaveBeenCalledWith(
      { type: "user", id: userId },
      requestId,
      ["n_TASK001", "n_SUMMARY"],
      {},
    );
    const body = await response.json<{ data: { items: Array<Record<string, unknown>> } }>();
    expect(body.data.items).toEqual([
      {
        node_ref: "n_TASK001",
        comments: [
          {
            id: "33851ab2-5a7c-4b6e-9f9a-0d9b6bbcf001",
            node_ref: "n_TASK001",
            developer_profile_id: developerProfileId,
            content: "Implemented by Alex",
            created_at: "2026-10-25T00:00:00.000Z",
            updated_at: "2026-10-25T00:00:00.000Z",
            developer_profile: { id: developerProfileId, name: "Alex", avatar_uri: null },
          },
        ],
      },
    ]);
  });

  it("rejects malformed node refs before reaching the service", async () => {
    const { app, services } = fixture();

    const response = await app.request(
      `/api/v1/delivery-requests/${requestId}/task-graph/comments?node_refs=n_TASK001,%20bad%20ref`,
      { headers: { "X-User-ID": userId } },
    );

    expect(response.status).toBe(400);
    expect(services.taskDiscussions.listCommentsByNodes).not.toHaveBeenCalled();
  });

  it("serves the same batch read for admin actors", async () => {
    const { app, services } = fixture();
    vi.mocked(services.taskDiscussions.listCommentsByNodes).mockResolvedValue(batch);

    const response = await app.request(
      `/api/v1/admin/delivery-requests/${requestId}/task-graph/comments?node_refs=n_TASK001`,
      { headers: { "X-Admin-ID": userId } },
    );

    expect(response.status).toBe(200);
    expect(services.taskDiscussions.listCommentsByNodes).toHaveBeenCalledWith(
      { type: "admin", id: userId },
      requestId,
      ["n_TASK001"],
    );
  });
});
