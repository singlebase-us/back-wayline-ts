import { describe, expect, it } from "vitest";
import type { AvatarStorage } from "../developer-profile/domain/avatar-storage";
import { InMemoryHubTransaction } from "../shared/infra/in-memory-hub-transaction";
import { createHubApp } from "../../platform/bootstrap/app";

const ownerId = "11111111-1111-4111-8111-111111111111";
const adminId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const mutationId = "33333333-3333-4333-8333-333333333333";

const unavailableAvatarStorage: AvatarStorage = {
  async upload() {
    throw new Error("not used");
  },
  async verifyObject() {
    throw new Error("not used");
  },
};

describe("task system HTTP API", () => {
  it("supports groups, revision history, admin status, graph mutations and comments", async () => {
    const transaction = new InMemoryHubTransaction();
    const app = createHubApp({
      readiness: { check: async () => undefined },
      transaction,
      avatarStorage: unavailableAvatarStorage,
    });
    const userHeaders = { "X-User-ID": ownerId };
    const adminHeaders = { "X-Admin-ID": adminId };

    const organization = await requestJson<{ id: string }>(
      app,
      "/api/v1/organizations",
      "POST",
      userHeaders,
      { name: "Studio" },
      201,
    );
    const groups = await requestJson<Array<{ id: string; is_default: boolean }>>(
      app,
      `/api/v1/organizations/${organization.id}/task-groups`,
      "GET",
      userHeaders,
      undefined,
      200,
    );
    const defaultGroup = groups.find((group) => group.is_default);
    expect(defaultGroup).toBeDefined();

    const customGroup = await requestJson<{ id: string }>(
      app,
      `/api/v1/organizations/${organization.id}/task-groups`,
      "POST",
      userHeaders,
      { name: "Backend" },
      201,
    );
    const delivery = await requestJson<{
      id: string;
      task_group_id: string;
      current_revision_number: number;
      graph_revision: number;
    }>(
      app,
      `/api/v1/organizations/${organization.id}/delivery-requests`,
      "POST",
      userHeaders,
      { task_group_id: customGroup.id, title: "Authentication", description: "Add login" },
      201,
    );
    expect(delivery).toMatchObject({
      task_group_id: customGroup.id,
      current_revision_number: 1,
      graph_revision: 0,
    });

    const tasksById = await requestJson<{
      items: Array<{ id: string; organization_name: string }>;
    }>(
      app,
      `/api/v1/admin/delivery-requests?id=${delivery.id}`,
      "GET",
      adminHeaders,
      undefined,
      200,
    );
    expect(tasksById.items.map((item) => item.id)).toEqual([delivery.id]);
    expect(tasksById.items[0]?.organization_name).toBe("Studio");

    const userTasks = await requestJson<{ items: Array<{ id: string }> }>(
      app,
      `/api/v1/organizations/${organization.id}/delivery-requests`,
      "GET",
      userHeaders,
      undefined,
      200,
    );
    expect(userTasks.items).toEqual([expect.objectContaining({ id: delivery.id })]);
    expect(userTasks.items[0]).not.toHaveProperty("organization_name");

    const tasksByOtherId = await requestJson<{ items: Array<{ id: string }> }>(
      app,
      "/api/v1/admin/delivery-requests?id=44444444-4444-4444-8444-444444444444",
      "GET",
      adminHeaders,
      undefined,
      200,
    );
    expect(tasksByOtherId.items).toEqual([]);

    const tasksByUserId = await requestJson<{ items: Array<{ user_id: string }> }>(
      app,
      `/api/v1/admin/delivery-requests?user_id=${ownerId}`,
      "GET",
      adminHeaders,
      undefined,
      200,
    );
    expect(tasksByUserId.items.map((item) => item.user_id)).toEqual([ownerId]);

    const tasksByOtherUser = await requestJson<{ items: Array<{ user_id: string }> }>(
      app,
      "/api/v1/admin/delivery-requests?user_id=22222222-2222-4222-8222-222222222222",
      "GET",
      adminHeaders,
      undefined,
      200,
    );
    expect(tasksByOtherUser.items).toEqual([]);

    const revised = await requestJson<{ current_revision_number: number; description: string }>(
      app,
      `/api/v1/delivery-requests/${delivery.id}/revisions`,
      "POST",
      userHeaders,
      {
        base_revision_number: 1,
        title: "Authentication",
        description: "Add login and logout",
        change_summary: "Add logout",
      },
      200,
    );
    expect(revised).toMatchObject({
      current_revision_number: 2,
      description: "Add login and logout",
    });

    await requestJson(
      app,
      `/api/v1/task-groups/${customGroup.id}`,
      "DELETE",
      userHeaders,
      undefined,
      200,
    );
    const moved = await requestJson<{ task_group_id: string }>(
      app,
      `/api/v1/delivery-requests/${delivery.id}`,
      "GET",
      userHeaders,
      undefined,
      200,
    );
    expect(moved.task_group_id).toBe(defaultGroup?.id);

    const adminDetail = await requestJson<{ id: string }>(
      app,
      `/api/v1/admin/delivery-requests/${delivery.id}`,
      "GET",
      adminHeaders,
      undefined,
      200,
    );
    expect(adminDetail.id).toBe(delivery.id);
    expect(adminDetail).not.toHaveProperty("organization_name");

    const completed = await requestJson<{ status: string }>(
      app,
      `/api/v1/admin/delivery-requests/${delivery.id}`,
      "PATCH",
      adminHeaders,
      { status: "completed" },
      200,
    );
    expect(completed.status).toBe("completed");

    const mutation = initialGraphMutation(delivery.id);
    const preview = await requestJson<{ resulting_revision: number }>(
      app,
      `/api/v1/admin/delivery-requests/${delivery.id}/task-graph/mutation-previews`,
      "POST",
      adminHeaders,
      mutation,
      200,
    );
    expect(preview.resulting_revision).toBe(1);
    expect(transaction.snapshot().deliveryRequests[0]?.graphRevision).toBe(0);

    const applied = await requestJson<{
      revision: number;
      created_refs: { nodes: Record<string, string> };
    }>(
      app,
      `/api/v1/admin/delivery-requests/${delivery.id}/task-graph/mutations`,
      "POST",
      adminHeaders,
      mutation,
      201,
    );
    expect(applied.revision).toBe(1);
    const taskRef = applied.created_refs.nodes.$node_1;
    expect(taskRef).toMatch(/^n_[A-Z0-9]{12}$/);

    const replay = await requestJson<{ revision: number }>(
      app,
      `/api/v1/admin/delivery-requests/${delivery.id}/task-graph/mutations`,
      "POST",
      adminHeaders,
      mutation,
      201,
    );
    expect(replay.revision).toBe(1);
    expect(transaction.snapshot().graphMutations).toHaveLength(1);

    const conflictResponse = await app.request(
      `http://hub/api/v1/admin/delivery-requests/${delivery.id}/task-graph/mutations`,
      jsonRequest("POST", adminHeaders, { ...mutation, summary: "different payload" }),
    );
    expect(conflictResponse.status).toBe(409);
    expect(await conflictResponse.json()).toMatchObject({ code: "GRAPH_MUTATION_ID_CONFLICT" });

    const graph = await requestJson<{
      revision: number;
      nodes: Array<{ ref: string; type: string; attributes: Record<string, unknown> }>;
    }>(
      app,
      `/api/v1/delivery-requests/${delivery.id}/task-graph`,
      "GET",
      userHeaders,
      undefined,
      200,
    );
    expect(graph).toMatchObject({ revision: 1 });
    expect(graph.nodes).toHaveLength(2);
    expect(graph.nodes.find((node) => node.type === "task")?.attributes).toMatchObject({
      title: "Implement authentication",
      description: "Implement login, refresh-token rotation, and logout endpoints.",
    });
    expect(graph.nodes.find((node) => node.type === "summary")?.attributes).not.toHaveProperty(
      "description",
    );

    const comment = await requestJson<{ node_ref: string; content: string }>(
      app,
      `/api/v1/delivery-requests/${delivery.id}/task-graph/nodes/${taskRef}/comments`,
      "POST",
      userHeaders,
      { content: " Please keep refresh tokens revocable. " },
      201,
    );
    expect(comment).toMatchObject({
      node_ref: taskRef,
      content: "Please keep refresh tokens revocable.",
    });

    const snapshot = transaction.snapshot();
    expect(snapshot.auditEvents.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        "task_group.created",
        "delivery_request.created",
        "delivery_request.revised",
        "task_group.deleted",
        "delivery_request.status_changed",
        "task_graph.mutated",
        "task_node_comment.created",
      ]),
    );
  });
});

function initialGraphMutation(graphId: string) {
  return {
    schema_version: "graph-mutation/v1",
    graph_type: "task-graph/v1",
    graph_id: graphId,
    base_revision: 0,
    mutation_id: mutationId,
    summary: "Create initial graph",
    operations: [
      {
        op_id: "op_1",
        op: "create_node",
        local_ref: "$node_1",
        node_type: "task",
        attributes: {
          title: "Implement authentication",
          description: "Implement login, refresh-token rotation, and logout endpoints.",
          status: "not_started",
          priority: "high",
          assignee_developer_profile_id: null,
          planned_start_at: null,
          estimated_minutes: 120,
          estimate_source: "manual",
        },
      },
      {
        op_id: "op_2",
        op: "create_node",
        local_ref: "$node_2",
        node_type: "summary",
        attributes: { title: "Authentication delivered" },
      },
      {
        op_id: "op_3",
        op: "create_edge",
        local_ref: "$edge_1",
        source_ref: "$node_1",
        target_ref: "$node_2",
        attributes: {},
      },
    ],
  };
}

async function requestJson<T = unknown>(
  app: ReturnType<typeof createHubApp>,
  path: string,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  headers: Record<string, string>,
  body: unknown,
  expectedStatus: number,
): Promise<T> {
  const response = await app.request(`http://hub${path}`, jsonRequest(method, headers, body));
  expect(response.status, await response.clone().text()).toBe(expectedStatus);
  const payload = await response.json<{ data: T }>();
  return payload.data;
}

function jsonRequest(
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  actorHeader: Record<string, string>,
  body?: unknown,
): RequestInit {
  return {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...actorHeader,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}
