import type { DependencyEdge, TaskNode } from "./task-graph";
import { taskGraphErrors } from "./error";
import type { GraphMutationPlan, TaskAttributes } from "./graph";

export interface MaterializedGraphCreates {
  nodes: TaskNode[];
  edges: DependencyEdge[];
}

export function materializeGraphCreates(
  plan: GraphMutationPlan,
  deliveryRequestId: string,
  currentNodes: TaskNode[],
  now: Date,
): MaterializedGraphCreates {
  const nodes = plan.createdNodes.map((node) => plannedNodeToRecord(node, deliveryRequestId, now));
  const nodeIdByRef = new Map(currentNodes.map((node) => [node.nodeRef, node.id]));
  for (const node of nodes) nodeIdByRef.set(node.nodeRef, node.id);
  const edges = plan.createdEdges.map((edge): DependencyEdge => {
    const sourceId = nodeIdByRef.get(edge.sourceRef);
    const targetId = nodeIdByRef.get(edge.targetRef);
    if (!sourceId || !targetId) throw taskGraphErrors.graphInvalid;
    return {
      id: edge.id,
      deliveryRequestId,
      edgeRef: edge.ref,
      predecessorTaskNodeId: sourceId,
      successorTaskNodeId: targetId,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };
  });
  return { nodes, edges };
}

function plannedNodeToRecord(
  node: GraphMutationPlan["createdNodes"][number],
  deliveryRequestId: string,
  now: Date,
): TaskNode {
  if (node.type === "summary") {
    return {
      id: node.id,
      deliveryRequestId,
      nodeRef: node.ref,
      nodeType: "summary",
      title: node.attributes.title,
      description: "",
      commentCount: 0,
      status: null,
      priority: null,
      assigneeDeveloperProfileIds: [],
      plannedStartAt: null,
      estimatedMinutes: null,
      estimateSource: null,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };
  }
  const attributes = node.attributes as TaskAttributes;
  return {
    id: node.id,
    deliveryRequestId,
    nodeRef: node.ref,
    nodeType: "task",
    title: attributes.title,
    description: attributes.description,
    commentCount: 0,
    status: attributes.status,
    priority: attributes.priority,
    assigneeDeveloperProfileIds: attributes.assignee_developer_profile_ids,
    plannedStartAt: attributes.planned_start_at ? new Date(attributes.planned_start_at) : null,
    estimatedMinutes: attributes.estimated_minutes,
    estimateSource: attributes.estimate_source,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}
