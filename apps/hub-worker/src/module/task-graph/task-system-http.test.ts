/* eslint-disable @typescript-eslint/unbound-method -- service methods are Vitest mocks */
import { mockPort } from "@wayline/testing";
import { describe, expect, it, vi } from "vitest";
import type { DeveloperProfileService } from "../developer-profile/service/developer-profile-service";
import type { DeliveryRequest } from "../delivery-request/domain/delivery-request";
import type { DeliveryRequestService } from "../delivery-request/service/delivery-request-service";
import type { OrganizationService } from "../organization/service/organization-service";
import type { TaskNodeComment } from "../task-discussion/domain/task-node-comment";
import type { TaskDiscussionService } from "../task-discussion/service/task-discussion-service";
import { createHubApp, type HubServices } from "../../platform/bootstrap/app";
import type { GraphMutationService } from "./service/graph-mutation-service";

const ownerId = "11111111-1111-4111-8111-111111111111";
const adminId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const organizationId = "22222222-2222-4222-8222-222222222222";
const deliveryRequestId = "33333333-3333-4333-8333-333333333333";
const groupId = "44444444-4444-4444-8444-444444444444";
const mutationId = "55555555-5555-4555-8555-555555555555";
const commentId = "66666666-6666-4666-8666-666666666666";
const now = new Date("2026-10-20T08:00:00.000Z");

describe("task system HTTP API", () => {
  it("adds organization_name only to the admin task list", async () => {
    const { app, services } = fixture();
    const request = deliveryRequest();
    vi.mocked(services.deliveryRequests.listDeliveryRequests).mockResolvedValue({
      items: [{ request, organizationName: "Studio" }],
      nextCursor: null,
    });

    const admin = await requestJson<{ items: Array<Record<string, unknown>> }>(
      app,
      `/api/v1/admin/delivery-requests?id=${deliveryRequestId}`,
      "GET",
      { "X-Admin-ID": adminId },
    );
    expect(admin.items[0]).toMatchObject({
      id: deliveryRequestId,
      organization_name: "Studio",
    });

    const user = await requestJson<{ items: Array<Record<string, unknown>> }>(
      app,
      `/api/v1/organizations/${organizationId}/delivery-requests`,
      "GET",
      { "X-User-ID": ownerId },
    );
    expect(user.items[0]).toMatchObject({ id: deliveryRequestId });
    expect(user.items[0]).not.toHaveProperty("organization_name");
  });

  it("preserves task descriptions in graph output and maps mutation submission", async () => {
    const { app, services } = fixture();
    vi.mocked(services.graphMutations.getGraph).mockResolvedValue({
      schema_version: "graph-document/v1",
      graph_type: "task-graph/v1",
      graph_id: deliveryRequestId,
      revision: 1,
      nodes: [
        {
          ref: "n_TASK00000001",
          type: "task",
          attributes: {
            title: "Implement authentication",
            description: "Implement login, token refresh, and logout.",
            status: "not_started",
            priority: "high",
            assignee_developer_profile_id: null,
            planned_start_at: null,
            estimated_minutes: 120,
            estimate_source: "manual",
          },
          metadata: { comment_count: 2 },
        },
        {
          ref: "n_SUMMARY00001",
          type: "summary",
          attributes: { title: "Authentication delivered" },
          metadata: { comment_count: 0 },
        },
      ],
      edges: [],
    });
    vi.mocked(services.graphMutations.applyMutation).mockResolvedValue({
      mutation_id: mutationId,
      graph_id: deliveryRequestId,
      previous_revision: 0,
      revision: 1,
      created_refs: { nodes: {}, edges: {} },
    });

    const graph = await requestJson<{
      nodes: Array<{
        type: string;
        attributes: Record<string, unknown>;
        metadata: { comment_count: number };
      }>;
    }>(app, `/api/v1/delivery-requests/${deliveryRequestId}/task-graph`, "GET", {
      "X-User-ID": ownerId,
    });
    expect(graph.nodes.find(({ type }) => type === "task")?.attributes).toMatchObject({
      description: "Implement login, token refresh, and logout.",
    });
    expect(graph.nodes.find(({ type }) => type === "task")).toMatchObject({
      metadata: { comment_count: 2 },
    });
    expect(graph.nodes.find(({ type }) => type === "summary")?.attributes).not.toHaveProperty(
      "description",
    );

    const mutation = initialMutation();
    const applied = await requestJson<{ revision: number }>(
      app,
      `/api/v1/admin/delivery-requests/${deliveryRequestId}/task-graph/mutations`,
      "POST",
      { "X-Admin-ID": adminId },
      mutation,
      201,
    );
    expect(applied.revision).toBe(1);
    expect(services.graphMutations.applyMutation).toHaveBeenCalledWith(
      expect.objectContaining({ id: adminId, type: "admin" }),
      deliveryRequestId,
      mutation,
      expect.any(String),
    );
  });

  it("maps the Admin Task Graph draft lifecycle", async () => {
    const { app, services } = fixture();
    const mutation = initialMutation();
    const draft = {
      delivery_request_id: deliveryRequestId,
      base_graph_revision: 0,
      mutation,
      created_by_admin_id: adminId,
      updated_by_admin_id: adminId,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    };
    vi.mocked(services.graphMutations.getDraft).mockResolvedValue(draft);
    vi.mocked(services.graphMutations.saveDraft).mockResolvedValue(draft);
    vi.mocked(services.graphMutations.previewDraft).mockResolvedValue({
      valid: true,
      graph_id: deliveryRequestId,
      base_revision: 0,
      resulting_revision: 1,
      diff: {
        created_nodes: ["$node_summary"],
        updated_nodes: [],
        deleted_nodes: [],
        created_edges: [],
        updated_edges: [],
        deleted_edges: [],
      },
      graph: {
        schema_version: "graph-document/v1",
        graph_type: "task-graph/v1",
        graph_id: deliveryRequestId,
        revision: 1,
        nodes: [
          {
            ref: "n_PREVIEW001",
            type: "summary",
            attributes: { title: "Authentication delivered" },
            metadata: { comment_count: 0 },
          },
        ],
        edges: [],
      },
    });
    vi.mocked(services.graphMutations.applyDraft).mockResolvedValue({
      mutation_id: mutationId,
      graph_id: deliveryRequestId,
      previous_revision: 0,
      revision: 1,
      created_refs: { nodes: {}, edges: {} },
    });
    vi.mocked(services.graphMutations.deleteDraft).mockResolvedValue({
      delivery_request_id: deliveryRequestId,
    });

    const path = `/api/v1/admin/delivery-requests/${deliveryRequestId}/task-graph/draft`;
    expect(await requestJson(app, path, "GET", { "X-Admin-ID": adminId })).toEqual(draft);
    expect(await requestJson(app, path, "PUT", { "X-Admin-ID": adminId }, mutation)).toEqual(draft);
    expect(
      await requestJson<{ graph: { revision: number } }>(app, `${path}/preview`, "POST", {
        "X-Admin-ID": adminId,
      }),
    ).toMatchObject({ graph: { revision: 1 } });
    expect(
      await requestJson<{ revision: number }>(
        app,
        `${path}/apply`,
        "POST",
        { "X-Admin-ID": adminId },
        undefined,
        201,
      ),
    ).toMatchObject({ revision: 1 });
    expect(await requestJson(app, path, "DELETE", { "X-Admin-ID": adminId })).toEqual({
      delivery_request_id: deliveryRequestId,
    });
    expect(services.graphMutations.saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ id: adminId, type: "admin" }),
      deliveryRequestId,
      mutation,
    );
  });

  it("maps task node comment creation without mutating graph state in the router", async () => {
    const { app, services } = fixture();
    const comment: TaskNodeComment = {
      id: commentId,
      taskNodeId: "77777777-7777-4777-8777-777777777777",
      userId: ownerId,
      content: "Keep refresh tokens revocable.",
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };
    vi.mocked(services.taskDiscussions.createComment).mockResolvedValue({
      comment,
      nodeRef: "n_TASK00000001",
    });

    const result = await requestJson<{ node_ref: string; content: string }>(
      app,
      `/api/v1/delivery-requests/${deliveryRequestId}/task-graph/nodes/n_TASK00000001/comments`,
      "POST",
      { "X-User-ID": ownerId },
      { content: comment.content },
      201,
    );
    expect(result).toMatchObject({ node_ref: "n_TASK00000001", content: comment.content });
  });
});

function fixture() {
  const services: HubServices = {
    organizations: mockPort<OrganizationService>(),
    developerProfiles: mockPort<DeveloperProfileService>(),
    deliveryRequests: mockPort<DeliveryRequestService>(),
    graphMutations: mockPort<GraphMutationService>(),
    taskDiscussions: mockPort<TaskDiscussionService>(),
  };
  return {
    services,
    app: createHubApp({ readiness: { check: async () => undefined }, services }),
  };
}

function deliveryRequest(): DeliveryRequest {
  return {
    id: deliveryRequestId,
    organizationId,
    taskGroupId: groupId,
    title: "Authentication",
    description: "Add login",
    status: "pending_analysis",
    currentRevisionNumber: 1,
    graphRevision: 0,
    userId: ownerId,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

function initialMutation() {
  return {
    schema_version: "graph-mutation/v1" as const,
    graph_type: "task-graph/v1" as const,
    graph_id: deliveryRequestId,
    base_revision: 0,
    mutation_id: mutationId,
    summary: "Create initial graph",
    operations: [
      {
        op_id: "create_summary",
        op: "create_node" as const,
        local_ref: "$node_summary",
        node_type: "summary" as const,
        attributes: { title: "Authentication delivered" },
      },
    ],
  };
}

async function requestJson<T>(
  app: ReturnType<typeof createHubApp>,
  path: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  headers: Record<string, string>,
  body?: unknown,
  expectedStatus = 200,
): Promise<T> {
  const response = await app.request(`http://hub${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  expect(response.status, await response.clone().text()).toBe(expectedStatus);
  return (await response.json<{ data: T }>()).data;
}
