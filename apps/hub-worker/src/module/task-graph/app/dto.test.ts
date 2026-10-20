import { describe, expect, it } from "vitest";
import { graphMutationRequestSchema } from "./dto";

const graphId = "10000000-0000-4000-8000-000000000001";
const mutationId = "10000000-0000-4000-8000-000000000002";

describe("task graph mutation DTO", () => {
  it("requires a non-blank description when creating a task node", () => {
    expect(parseCreateTask(undefined).success).toBe(false);
    expect(parseCreateTask("   ").success).toBe(false);
    expect(parseCreateTask("Implement the authentication endpoints.").success).toBe(true);
  });

  it("does not allow description on summary nodes or in unset_attributes", () => {
    const summary = request({
      op_id: "create_summary",
      op: "create_node",
      local_ref: "$node_summary",
      node_type: "summary",
      attributes: { title: "Delivered", description: "Not allowed" },
    });
    expect(graphMutationRequestSchema.safeParse(summary).success).toBe(false);

    const unsetDescription = request({
      op_id: "update_task",
      op: "update_node",
      node_ref: "n_ABCDEF",
      set_attributes: {},
      unset_attributes: ["description"],
    });
    expect(graphMutationRequestSchema.safeParse(unsetDescription).success).toBe(false);
  });

  it("accepts up to 20 unique assignees and rejects duplicate or legacy values", () => {
    const assignees = Array.from(
      { length: 20 },
      (_, index) => `10000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`,
    );
    expect(parseCreateTask("Task", assignees).success).toBe(true);
    expect(parseCreateTask("Task", [...assignees, graphId]).success).toBe(false);
    expect(parseCreateTask("Task", [graphId, graphId]).success).toBe(false);

    const legacy = request({
      op_id: "update_task",
      op: "update_node",
      node_ref: "n_ABCDEF",
      set_attributes: { assignee_developer_profile_id: graphId },
      unset_attributes: [],
    });
    expect(graphMutationRequestSchema.safeParse(legacy).success).toBe(false);
  });
});

function parseCreateTask(description: string | undefined, assigneeIds: string[] = []) {
  return graphMutationRequestSchema.safeParse(
    request({
      op_id: "create_task",
      op: "create_node",
      local_ref: "$node_task",
      node_type: "task",
      attributes: {
        title: "Implement authentication",
        ...(description === undefined ? {} : { description }),
        status: "not_started",
        priority: "medium",
        assignee_developer_profile_ids: assigneeIds,
        planned_start_at: null,
        estimated_minutes: null,
        estimate_source: null,
      },
    }),
  );
}

function request(operation: Record<string, unknown>) {
  return {
    schema_version: "graph-mutation/v1",
    graph_type: "task-graph/v1",
    graph_id: graphId,
    base_revision: 0,
    mutation_id: mutationId,
    summary: "Test mutation",
    operations: [operation],
  };
}
