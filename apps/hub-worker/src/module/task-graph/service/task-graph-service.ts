import { type ActorContext, ActorType } from "@wayline/common/identity";
import type { TaskGraphTransaction } from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import { taskGraphErrors as errors } from "../domain/error";
import type { ExecutionInput, GraphDocument } from "../app/dto";
import type { TaskGraphSnapshot } from "../domain/store";
export class TaskGraphService {
  constructor(private readonly transaction: TaskGraphTransaction) {}
  async getGraph(actor: ActorContext | null, id: string): Promise<GraphDocument> {
    if (!actor || !isUuid(actor.id)) throw errors.authenticationRequired;
    if (!isUuid(id)) throw errors.invalidInput;
    return this.transaction.run(async (repos) => {
      // A stable aggregate lock prevents mixing nodes from two published versions.
      const request = await repos.deliveryRequests.lockDeliveryRequest(id);
      if (!request || !(await repos.organizationAccess.exists(request.organizationId)))
        throw errors.notFound;
      if (
        actor.type === ActorType.HubUser &&
        !(await repos.organizationAccess.hasMembership(request.organizationId, actor.id))
      )
        throw errors.notFound;
      const graph = await repos.taskGraphs.loadGraph(id);
      if (!graph) throw errors.notFound;
      return presentGraph(graph);
    });
  }
  async updateExecution(
    actor: ActorContext | null,
    id: string,
    nodeRef: string,
    input: ExecutionInput,
    requestId: string,
  ) {
    if (!actor || !isUuid(actor.id)) throw errors.authenticationRequired;
    if (actor.type !== ActorType.AdminUser) throw errors.forbidden;
    if (!isUuid(id)) throw errors.invalidInput;
    return this.transaction.run(async (repos) => {
      const request = await repos.deliveryRequests.lockDeliveryRequest(id);
      if (!request || !(await repos.organizationAccess.exists(request.organizationId)))
        throw errors.notFound;
      if (
        input.assignee_developer_profile_ids &&
        !(await repos.developerEligibility.allAssignable(input.assignee_developer_profile_ids))
      )
        throw errors.invalidInput;
      const now = new Date();
      const nodeId = await repos.taskGraphs.updateExecution(
        id,
        nodeRef,
        {
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.planned_start_at !== undefined
            ? { plannedStartAt: input.planned_start_at ? new Date(input.planned_start_at) : null }
            : {}),
          ...(input.assignee_developer_profile_ids !== undefined
            ? { assigneeDeveloperProfileIds: input.assignee_developer_profile_ids }
            : {}),
        },
        now,
      );
      await repos.audits.append({
        id: crypto.randomUUID(),
        actorType: actor.type,
        actorId: actor.id,
        action: "task_node.execution_updated",
        resourceType: "task_node",
        resourceId: nodeId,
        organizationId: request.organizationId,
        requestId,
        changes: input,
        createdAt: now,
      });
      return { node_ref: nodeRef };
    });
  }
}
function presentGraph(graph: TaskGraphSnapshot): GraphDocument {
  const refs = new Map(graph.nodes.map((node) => [node.id, node.nodeRef]));
  return {
    schema_version: "graph-document/v2",
    graph_type: "task-graph/v1",
    graph_id: graph.request.id,
    published_version_id: graph.request.publishedVersionId,
    nodes: graph.nodes.map((node) => ({
      ref: node.nodeRef,
      type: node.nodeType,
      metadata: { comment_count: node.commentCount },
      attributes:
        node.nodeType === "summary"
          ? { title: node.title }
          : {
              title: node.title,
              description: node.description,
              estimated_minutes: node.estimatedMinutes,
              estimate_source: node.estimateSource,
              status: node.status,
              priority: node.priority,
              planned_start_at: node.plannedStartAt?.toISOString() ?? null,
              assignee_developer_profile_ids: node.assigneeDeveloperProfileIds,
            },
    })),
    edges: graph.edges.map((edge) => ({
      ref: edge.edgeRef,
      source: refs.get(edge.predecessorTaskNodeId)!,
      target: refs.get(edge.successorTaskNodeId)!,
      attributes: {},
    })),
  };
}
