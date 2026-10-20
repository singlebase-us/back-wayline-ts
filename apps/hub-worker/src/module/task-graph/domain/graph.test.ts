import { describe, expect, it } from "vitest";
import { planGraphMutation, type TaskAttributes } from "./graph";
import type { DependencyEdge, TaskNode } from "./task-graph";
import { taskGraphErrors } from "./error";

describe("task graph domain", () => {
  it("rejects an initial graph without exactly one summary", () => {
    expect(() =>
      planGraphMutation(
        [],
        [],
        {
          base_revision: 0,
          operations: [
            {
              op_id: "op_1",
              op: "create_node",
              local_ref: "$node_1",
              node_type: "task",
              attributes: taskAttributes("orphan"),
            },
          ],
        },
        allocator(),
      ),
    ).toThrow(taskGraphErrors.graphInvalid);
  });

  it("rejects duplicate operations for the same entity", () => {
    expect(() =>
      planGraphMutation(
        [],
        [],
        {
          base_revision: 0,
          operations: [
            { op_id: "op_1", op: "delete_node", node_ref: "n_ABCDEF" },
            { op_id: "op_2", op: "delete_node", node_ref: "n_ABCDEF" },
          ],
        },
        allocator(),
      ),
    ).toThrow("conflicting graph operations");
  });

  it("requires incident edges to be deleted explicitly before a node", () => {
    const task = node("10000000-0000-4000-8000-000000000001", "n_TASK01", "task");
    const summary = node("10000000-0000-4000-8000-000000000002", "n_SUMMARY", "summary");
    const edge: DependencyEdge = {
      id: "10000000-0000-4000-8000-000000000003",
      deliveryRequestId: task.deliveryRequestId,
      edgeRef: "e_EDGE01",
      predecessorTaskNodeId: task.id,
      successorTaskNodeId: summary.id,
      isDeleted: false,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };

    expect(() =>
      planGraphMutation(
        [task, summary],
        [edge],
        {
          base_revision: 1,
          operations: [{ op_id: "op_1", op: "delete_node", node_ref: task.nodeRef }],
        },
        allocator(),
      ),
    ).toThrow(expect.objectContaining({ graphCode: "GRAPH_NODE_HAS_EDGES" }));
  });
});

function taskAttributes(title: string): TaskAttributes {
  return {
    title,
    description: `Description for ${title}`,
    status: "not_started",
    priority: "medium",
    assignee_developer_profile_id: null,
    planned_start_at: null,
    estimated_minutes: null,
    estimate_source: null,
  };
}

function allocator() {
  let node = 0;
  let edge = 0;
  return {
    node: () => `n_TEST${String(++node).padStart(4, "0")}`,
    edge: () => `e_TEST${String(++edge).padStart(4, "0")}`,
  };
}

function node(id: string, nodeRef: string, nodeType: "task" | "summary"): TaskNode {
  return {
    id,
    deliveryRequestId: "20000000-0000-4000-8000-000000000001",
    nodeRef,
    nodeType,
    title: nodeType === "summary" ? "Done" : "Task",
    description: nodeType === "summary" ? "" : "Task description",
    commentCount: 0,
    status: nodeType === "task" ? "not_started" : null,
    priority: nodeType === "task" ? "medium" : null,
    assigneeDeveloperProfileId: null,
    plannedStartAt: null,
    estimatedMinutes: null,
    estimateSource: null,
    isDeleted: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}
