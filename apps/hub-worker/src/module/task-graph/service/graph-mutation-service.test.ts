import { ActorType, type ActorContext } from "@wayline/common/identity";
import { mockPort } from "@wayline/testing";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { AuditRepository } from "../../audit/domain/repository";
import type { DeveloperEligibility } from "../../developer-profile/domain/eligibility";
import type { OrganizationAccessPolicy } from "../../organization/domain/access";
import type { TaskGraphRepositories, TaskGraphTransaction } from "../../shared/app/transaction";
import type { GraphMutationRequest } from "../app/dto";
import { taskGraphErrors } from "../domain/error";
import type { GraphMutationStore, TaskGraphSnapshot } from "../domain/store";
import type { TaskGraphDraft } from "../domain/task-graph";
import { GraphMutationService } from "./graph-mutation-service";

const deliveryRequestId = "10000000-0000-4000-8000-000000000001";
const organizationId = "20000000-0000-4000-8000-000000000001";
const adminId = "30000000-0000-4000-8000-000000000001";
const mutationId = "40000000-0000-4000-8000-000000000001";
const now = new Date("2026-10-21T00:00:00.000Z");
const admin: ActorContext = { type: ActorType.AdminUser, id: adminId };

describe("GraphMutationService drafts", () => {
  let repositories: TaskGraphRepositories;
  let taskGraphs: GraphMutationStore;
  let service: GraphMutationService;
  let loadGraph: Mock<GraphMutationStore["loadGraph"]>;
  let upsertDraft: Mock<GraphMutationStore["upsertDraft"]>;
  let deleteDraft: Mock<GraphMutationStore["deleteDraft"]>;
  let persistMutation: Mock<GraphMutationStore["persistMutation"]>;
  let appendAudit: Mock<AuditRepository["append"]>;
  let allAssignable: Mock<DeveloperEligibility["allAssignable"]>;

  beforeEach(() => {
    loadGraph = vi.fn<GraphMutationStore["loadGraph"]>().mockResolvedValue(graph());
    upsertDraft = vi.fn<GraphMutationStore["upsertDraft"]>(async (value: TaskGraphDraft) => value);
    deleteDraft = vi.fn<GraphMutationStore["deleteDraft"]>().mockResolvedValue(true);
    persistMutation = vi.fn<GraphMutationStore["persistMutation"]>().mockResolvedValue(undefined);
    appendAudit = vi.fn<AuditRepository["append"]>().mockResolvedValue(undefined);
    allAssignable = vi.fn<DeveloperEligibility["allAssignable"]>().mockResolvedValue(true);
    taskGraphs = mockPort<GraphMutationStore>({
      loadGraph,
      lockGraph: vi.fn().mockResolvedValue(graph()),
      findMutation: vi.fn().mockResolvedValue(null),
      findDraft: vi.fn().mockResolvedValue(draft()),
      lockDraft: vi.fn().mockResolvedValue(draft()),
      upsertDraft,
      deleteDraft,
      persistMutation,
    });
    repositories = {
      organizationAccess: mockPort<OrganizationAccessPolicy>({
        exists: vi.fn().mockResolvedValue(true),
      }),
      developerEligibility: mockPort<DeveloperEligibility>({
        allAssignable,
      }),
      taskGraphs,
      audits: mockPort<AuditRepository>({ append: appendAudit }),
    };
    const transaction: TaskGraphTransaction = {
      run: async (operation) => await operation(repositories),
    };
    service = new GraphMutationService(transaction, () => now);
  });

  it("exposes projected comment counts without changing graph attributes", async () => {
    const snapshot = graph();
    const taskNode = existingTaskNode();
    snapshot.nodes = [taskNode];
    loadGraph.mockResolvedValueOnce(snapshot);

    const document = await service.getGraph(admin, deliveryRequestId);

    expect(document.nodes[0]).toMatchObject({
      ref: taskNode.nodeRef,
      attributes: {
        title: taskNode.title,
        assignee_developer_profile_ids: taskNode.assigneeDeveloperProfileIds,
      },
      metadata: { comment_count: 2 },
    });
    expect(document.revision).toBe(0);
  });

  it("creates the draft only when it is saved", async () => {
    const saved = await service.saveDraft(admin, deliveryRequestId, mutation());

    expect(saved).toMatchObject({
      delivery_request_id: deliveryRequestId,
      base_graph_revision: 0,
      mutation: { mutation_id: mutationId },
    });
    expect(upsertDraft).toHaveBeenCalledOnce();
  });

  it("previews the stored mutation as an effective graph", async () => {
    const preview = await service.previewDraft(admin, deliveryRequestId);

    expect(preview).toMatchObject({
      valid: true,
      graph_id: deliveryRequestId,
      graph: { revision: 1 },
      diff: {
        created_nodes: ["$node_task", "$node_summary"],
        created_edges: ["$edge_summary"],
      },
    });
    expect(preview.graph.nodes).toHaveLength(2);
    expect(preview.graph.nodes.every((node) => node.metadata.comment_count === 0)).toBe(true);
    expect(preview.graph.edges).toHaveLength(1);
    expect(allAssignable).toHaveBeenCalledWith([
      "80000000-0000-4000-8000-000000000001",
      "80000000-0000-4000-8000-000000000002",
    ]);
  });

  it("applies the stored mutation and deletes the draft in the transaction", async () => {
    const result = await service.applyDraft(admin, deliveryRequestId, "request-1");

    expect(result).toMatchObject({
      mutation_id: mutationId,
      graph_id: deliveryRequestId,
      previous_revision: 0,
      revision: 1,
    });
    expect(persistMutation).toHaveBeenCalledOnce();
    expect(deleteDraft).toHaveBeenCalledWith(deliveryRequestId);
    expect(appendAudit).toHaveBeenCalledOnce();
  });

  it("rejects a draft preview when any assignee is unavailable", async () => {
    allAssignable.mockResolvedValueOnce(false);

    await expect(service.previewDraft(admin, deliveryRequestId)).rejects.toBe(
      taskGraphErrors.graphInvalid,
    );
  });
});

function graph(): TaskGraphSnapshot {
  return {
    request: {
      id: deliveryRequestId,
      organizationId,
      taskGroupId: "50000000-0000-4000-8000-000000000001",
      title: "Authentication",
      description: "Implement authentication",
      status: "confirming",
      currentRevisionNumber: 1,
      graphRevision: 0,
      userId: "60000000-0000-4000-8000-000000000001",
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    },
    nodes: [],
    edges: [],
  };
}

function draft(): TaskGraphDraft {
  return {
    deliveryRequestId,
    baseGraphRevision: 0,
    mutationPayload: mutation(),
    createdByAdminId: adminId,
    updatedByAdminId: adminId,
    createdAt: now,
    updatedAt: now,
  };
}

function existingTaskNode(): TaskGraphSnapshot["nodes"][number] {
  return {
    id: "70000000-0000-4000-8000-000000000001",
    deliveryRequestId,
    nodeRef: "n_TASK00000001",
    nodeType: "task",
    title: "Implement authentication",
    description: "Implement login and token refresh.",
    commentCount: 2,
    status: "not_started",
    priority: "medium",
    assigneeDeveloperProfileIds: ["80000000-0000-4000-8000-000000000001"],
    plannedStartAt: null,
    estimatedMinutes: null,
    estimateSource: null,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

function mutation(): GraphMutationRequest {
  return {
    schema_version: "graph-mutation/v1",
    graph_type: "task-graph/v1",
    graph_id: deliveryRequestId,
    base_revision: 0,
    mutation_id: mutationId,
    summary: "Create authentication plan",
    operations: [
      {
        op_id: "create_task",
        op: "create_node",
        local_ref: "$node_task",
        node_type: "task",
        attributes: {
          title: "Implement authentication",
          description: "Implement login and token refresh.",
          status: "not_started",
          priority: "medium",
          assignee_developer_profile_ids: [
            "80000000-0000-4000-8000-000000000001",
            "80000000-0000-4000-8000-000000000002",
          ],
          planned_start_at: null,
          estimated_minutes: null,
          estimate_source: null,
        },
      },
      {
        op_id: "create_summary",
        op: "create_node",
        local_ref: "$node_summary",
        node_type: "summary",
        attributes: { title: "Delivered" },
      },
      {
        op_id: "connect_summary",
        op: "create_edge",
        local_ref: "$edge_summary",
        source_ref: "$node_task",
        target_ref: "$node_summary",
        attributes: {},
      },
    ],
  };
}
