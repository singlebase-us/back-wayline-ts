import type {
  DependencyEdge,
  EstimateSource,
  TaskNode,
  TaskNodePatch,
  TaskNodeStatus,
  TaskPriority,
} from "./task-graph";
import { graphError, taskGraphErrors } from "./error";

export interface TaskAttributes {
  title: string;
  description: string;
  status: TaskNodeStatus;
  priority: TaskPriority;
  assignee_developer_profile_ids: string[];
  planned_start_at: string | null;
  estimated_minutes: number | null;
  estimate_source: EstimateSource | null;
}

export interface SummaryAttributes {
  title: string;
}

export type NodeAttributes = TaskAttributes | SummaryAttributes;

export interface GraphDocumentNode {
  ref: string;
  type: "task" | "summary";
  attributes: Record<string, unknown>;
  metadata: { comment_count: number };
}

export interface GraphDocumentEdge {
  ref: string;
  source: string;
  target: string;
  attributes: Record<string, never>;
}

export type GraphOperationInput =
  | {
      op_id: string;
      op: "create_node";
      local_ref: string;
      node_type: "task";
      attributes: TaskAttributes;
    }
  | {
      op_id: string;
      op: "create_node";
      local_ref: string;
      node_type: "summary";
      attributes: SummaryAttributes;
    }
  | {
      op_id: string;
      op: "update_node";
      node_ref: string;
      set_attributes: Record<string, unknown>;
      unset_attributes: string[];
    }
  | { op_id: string; op: "delete_node"; node_ref: string }
  | {
      op_id: string;
      op: "create_edge";
      local_ref: string;
      source_ref: string;
      target_ref: string;
      attributes: Record<string, never>;
    }
  | {
      op_id: string;
      op: "update_edge";
      edge_ref: string;
      set_attributes: Record<string, never>;
      unset_attributes: string[];
    }
  | { op_id: string; op: "delete_edge"; edge_ref: string };

export interface GraphMutationInput {
  base_revision: number;
  operations: GraphOperationInput[];
}

export interface PlannedNode {
  id: string;
  ref: string;
  type: "task" | "summary";
  attributes: NodeAttributes;
  existing?: TaskNode;
}

export interface PlannedEdge {
  id: string;
  ref: string;
  sourceRef: string;
  targetRef: string;
  existing?: DependencyEdge;
}

export interface GraphMutationPlan {
  createdNodes: PlannedNode[];
  updatedNodes: Array<{ node: TaskNode; patch: TaskNodePatch }>;
  deletedNodes: TaskNode[];
  createdEdges: PlannedEdge[];
  deletedEdges: DependencyEdge[];
  createdRefs: { nodes: Record<string, string>; edges: Record<string, string> };
  resultingNodes: PlannedNode[];
  resultingEdges: PlannedEdge[];
  diff: {
    created_nodes: string[];
    updated_nodes: string[];
    deleted_nodes: string[];
    created_edges: string[];
    updated_edges: string[];
    deleted_edges: string[];
  };
}

export interface RefAllocator {
  node(): string;
  edge(): string;
}

export function planGraphMutation(
  currentNodes: TaskNode[],
  currentEdges: DependencyEdge[],
  input: GraphMutationInput,
  allocate: RefAllocator,
): GraphMutationPlan {
  validateOperationConflicts(input.operations);

  const nodes = new Map<string, PlannedNode>(
    currentNodes.map((node) => [node.nodeRef, fromTaskNode(node)]),
  );
  const edges = new Map<string, PlannedEdge>();
  const nodeRefById = new Map(currentNodes.map((node) => [node.id, node.nodeRef]));
  for (const edge of currentEdges) {
    const sourceRef = nodeRefById.get(edge.predecessorTaskNodeId);
    const targetRef = nodeRefById.get(edge.successorTaskNodeId);
    if (!sourceRef || !targetRef) throw taskGraphErrors.graphInvalid;
    edges.set(edge.edgeRef, {
      id: edge.id,
      ref: edge.edgeRef,
      sourceRef,
      targetRef,
      existing: edge,
    });
  }

  const deleteEdgeRefs = new Set(
    input.operations.filter(isOperation("delete_edge")).map((operation) => operation.edge_ref),
  );
  for (const operation of input.operations.filter(isOperation("delete_node"))) {
    const incident = [...edges.values()].filter(
      (edge) => edge.sourceRef === operation.node_ref || edge.targetRef === operation.node_ref,
    );
    const missing = incident.filter((edge) => !deleteEdgeRefs.has(edge.ref));
    if (missing.length > 0) {
      throw graphError(
        421009,
        409,
        "delete node edges first",
        operationPath(input, operation.op_id),
        {
          op_id: operation.op_id,
          node_ref: operation.node_ref,
          edge_refs: missing.map((edge) => edge.ref).sort(),
        },
        "GRAPH_NODE_HAS_EDGES",
      );
    }
  }

  const deletedEdges: DependencyEdge[] = [];
  for (const operation of input.operations.filter(isOperation("delete_edge"))) {
    const edge = edges.get(operation.edge_ref);
    if (!edge?.existing) throw referenceError(input, operation.op_id, operation.edge_ref);
    deletedEdges.push(edge.existing);
    edges.delete(operation.edge_ref);
  }

  const deletedNodes: TaskNode[] = [];
  for (const operation of input.operations.filter(isOperation("delete_node"))) {
    const node = nodes.get(operation.node_ref);
    if (!node?.existing) throw referenceError(input, operation.op_id, operation.node_ref);
    deletedNodes.push(node.existing);
    nodes.delete(operation.node_ref);
  }

  const updatedNodes: Array<{ node: TaskNode; patch: TaskNodePatch }> = [];
  for (const operation of input.operations.filter(isOperation("update_node"))) {
    const node = nodes.get(operation.node_ref);
    if (!node?.existing) throw referenceError(input, operation.op_id, operation.node_ref);
    const nextAttributes = updateAttributes(node, operation, input);
    const patch = attributesToPatch(node.type, nextAttributes);
    updatedNodes.push({ node: node.existing, patch });
    node.attributes = nextAttributes;
  }

  const createdRefs = { nodes: {} as Record<string, string>, edges: {} as Record<string, string> };
  const createdNodes: PlannedNode[] = [];
  for (const operation of input.operations.filter(isOperation("create_node"))) {
    const ref = allocate.node();
    createdRefs.nodes[operation.local_ref] = ref;
    const node: PlannedNode = {
      id: crypto.randomUUID(),
      ref,
      type: operation.node_type,
      attributes: operation.attributes,
    };
    createdNodes.push(node);
    nodes.set(ref, node);
  }

  const resolveNodeRef = (ref: string, operationId: string): string => {
    const resolved = createdRefs.nodes[ref] ?? ref;
    if (!nodes.has(resolved)) throw referenceError(input, operationId, ref);
    return resolved;
  };

  const createdEdges: PlannedEdge[] = [];
  for (const operation of input.operations.filter(isOperation("create_edge"))) {
    const ref = allocate.edge();
    createdRefs.edges[operation.local_ref] = ref;
    const edge: PlannedEdge = {
      id: crypto.randomUUID(),
      ref,
      sourceRef: resolveNodeRef(operation.source_ref, operation.op_id),
      targetRef: resolveNodeRef(operation.target_ref, operation.op_id),
    };
    createdEdges.push(edge);
    edges.set(ref, edge);
  }

  for (const operation of input.operations.filter(isOperation("update_edge"))) {
    if (!edges.get(operation.edge_ref)?.existing) {
      throw referenceError(input, operation.op_id, operation.edge_ref);
    }
  }

  validateFinalGraph(nodes, edges);
  return {
    createdNodes,
    updatedNodes,
    deletedNodes,
    createdEdges,
    deletedEdges,
    createdRefs,
    resultingNodes: [...nodes.values()],
    resultingEdges: [...edges.values()],
    diff: {
      created_nodes: input.operations
        .filter(isOperation("create_node"))
        .map((value) => value.local_ref),
      updated_nodes: input.operations
        .filter(isOperation("update_node"))
        .map((value) => value.node_ref),
      deleted_nodes: input.operations
        .filter(isOperation("delete_node"))
        .map((value) => value.node_ref),
      created_edges: input.operations
        .filter(isOperation("create_edge"))
        .map((value) => value.local_ref),
      updated_edges: input.operations
        .filter(isOperation("update_edge"))
        .map((value) => value.edge_ref),
      deleted_edges: input.operations
        .filter(isOperation("delete_edge"))
        .map((value) => value.edge_ref),
    },
  };
}

export function taskNodeToDocumentNode(node: TaskNode): GraphDocumentNode {
  return {
    ref: node.nodeRef,
    type: node.nodeType,
    metadata: { comment_count: node.commentCount },
    attributes:
      node.nodeType === "summary"
        ? { title: node.title }
        : {
            title: node.title,
            description: node.description,
            status: node.status,
            priority: node.priority,
            assignee_developer_profile_ids: node.assigneeDeveloperProfileIds,
            planned_start_at: node.plannedStartAt?.toISOString() ?? null,
            estimated_minutes: node.estimatedMinutes,
            estimate_source: node.estimateSource,
          },
  };
}

export function edgeToDocumentEdge(
  edge: DependencyEdge,
  nodeRefById: Map<string, string>,
): GraphDocumentEdge {
  const source = nodeRefById.get(edge.predecessorTaskNodeId);
  const target = nodeRefById.get(edge.successorTaskNodeId);
  if (!source || !target) throw taskGraphErrors.graphInvalid;
  return { ref: edge.edgeRef, source, target, attributes: {} };
}

function validateOperationConflicts(operations: GraphOperationInput[]): void {
  const operationIds = new Set<string>();
  const localRefs = new Set<string>();
  const entityOperations = new Map<string, string>();
  for (const [index, operation] of operations.entries()) {
    if (operationIds.has(operation.op_id)) throw conflictAt(index, operation, "duplicate op_id");
    operationIds.add(operation.op_id);
    if ("local_ref" in operation) {
      if (localRefs.has(operation.local_ref))
        throw conflictAt(index, operation, "duplicate local_ref");
      localRefs.add(operation.local_ref);
    }
    const entityRef = operationEntityRef(operation);
    if (entityRef) {
      if (entityOperations.has(entityRef))
        throw conflictAt(index, operation, "multiple operations for entity");
      entityOperations.set(entityRef, operation.op);
    }
    if (operation.op === "update_node") {
      const unset = new Set(operation.unset_attributes);
      if (unset.size !== operation.unset_attributes.length)
        throw conflictAt(index, operation, "duplicate unset attribute");
      if (Object.keys(operation.set_attributes).some((key) => unset.has(key))) {
        throw conflictAt(index, operation, "attribute cannot be set and unset");
      }
    }
  }
}

function operationEntityRef(operation: GraphOperationInput): string | undefined {
  if ("node_ref" in operation) return operation.node_ref;
  if ("edge_ref" in operation) return operation.edge_ref;
  return undefined;
}

function updateAttributes(
  node: PlannedNode,
  operation: Extract<GraphOperationInput, { op: "update_node" }>,
  input: GraphMutationInput,
): NodeAttributes {
  if (node.type === "summary") {
    const illegal = [
      ...Object.keys(operation.set_attributes),
      ...operation.unset_attributes,
    ].filter((key) => key !== "title");
    if (illegal.length > 0 || operation.unset_attributes.includes("title")) {
      throw graphError(
        421008,
        400,
        "invalid summary attributes",
        operationPath(input, operation.op_id),
        {
          op_id: operation.op_id,
          attributes: illegal,
        },
      );
    }
  }
  const attributes = { ...node.attributes } as Record<string, unknown>;
  Object.assign(attributes, operation.set_attributes);
  for (const key of operation.unset_attributes) attributes[key] = null;
  if (!attributes.title || typeof attributes.title !== "string") throw taskGraphErrors.graphInvalid;
  if (node.type === "task") {
    if ((attributes.estimated_minutes === null) !== (attributes.estimate_source === null)) {
      throw graphError(
        421008,
        400,
        "estimate fields must be set together",
        operationPath(input, operation.op_id),
        {
          op_id: operation.op_id,
        },
      );
    }
  }
  return attributes as unknown as NodeAttributes;
}

function attributesToPatch(type: "task" | "summary", attributes: NodeAttributes): TaskNodePatch {
  if (type === "summary") return { title: attributes.title };
  const task = attributes as TaskAttributes;
  return {
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    assigneeDeveloperProfileIds: task.assignee_developer_profile_ids,
    plannedStartAt: task.planned_start_at ? new Date(task.planned_start_at) : null,
    estimatedMinutes: task.estimated_minutes,
    estimateSource: task.estimate_source,
  };
}

function validateFinalGraph(
  nodes: Map<string, PlannedNode>,
  edges: Map<string, PlannedEdge>,
): void {
  const summaries = [...nodes.values()].filter((node) => node.type === "summary");
  if (summaries.length !== 1) throw taskGraphErrors.graphInvalid;
  const summary = summaries[0];
  if (!summary) throw taskGraphErrors.graphInvalid;
  const pairs = new Set<string>();
  const adjacency = new Map<string, string[]>([...nodes.keys()].map((ref) => [ref, []]));
  const reverse = new Map<string, string[]>([...nodes.keys()].map((ref) => [ref, []]));
  for (const edge of edges.values()) {
    if (
      !nodes.has(edge.sourceRef) ||
      !nodes.has(edge.targetRef) ||
      edge.sourceRef === edge.targetRef
    ) {
      throw taskGraphErrors.graphInvalid;
    }
    const pair = `${edge.sourceRef}\0${edge.targetRef}`;
    if (pairs.has(pair)) throw taskGraphErrors.graphInvalid;
    pairs.add(pair);
    adjacency.get(edge.sourceRef)?.push(edge.targetRef);
    reverse.get(edge.targetRef)?.push(edge.sourceRef);
  }
  if ((adjacency.get(summary.ref)?.length ?? 0) > 0) throw taskGraphErrors.graphInvalid;

  const indegrees = new Map([...nodes.keys()].map((ref) => [ref, 0]));
  for (const targets of adjacency.values()) {
    for (const target of targets) indegrees.set(target, (indegrees.get(target) ?? 0) + 1);
  }
  const queue = [...indegrees.entries()].filter(([, degree]) => degree === 0).map(([ref]) => ref);
  let visited = 0;
  while (queue.length > 0) {
    const ref = queue.shift();
    if (!ref) continue;
    visited += 1;
    for (const target of adjacency.get(ref) ?? []) {
      const degree = (indegrees.get(target) ?? 0) - 1;
      indegrees.set(target, degree);
      if (degree === 0) queue.push(target);
    }
  }
  if (visited !== nodes.size) throw taskGraphErrors.graphInvalid;

  const reachesSummary = new Set<string>([summary.ref]);
  const reverseQueue = [summary.ref];
  while (reverseQueue.length > 0) {
    const ref = reverseQueue.shift();
    if (!ref) continue;
    for (const predecessor of reverse.get(ref) ?? []) {
      if (!reachesSummary.has(predecessor)) {
        reachesSummary.add(predecessor);
        reverseQueue.push(predecessor);
      }
    }
  }
  if ([...nodes.values()].some((node) => node.type === "task" && !reachesSummary.has(node.ref))) {
    throw taskGraphErrors.graphInvalid;
  }
  if (
    [...nodes.values()].some(
      (node) => node.type === "task" && (adjacency.get(node.ref)?.length ?? 0) === 0,
    )
  ) {
    throw taskGraphErrors.graphInvalid;
  }
}

function fromTaskNode(node: TaskNode): PlannedNode {
  return {
    id: node.id,
    ref: node.nodeRef,
    type: node.nodeType,
    attributes:
      node.nodeType === "summary"
        ? { title: node.title }
        : {
            title: node.title,
            description: node.description,
            status: node.status ?? "not_started",
            priority: node.priority ?? "medium",
            assignee_developer_profile_ids: node.assigneeDeveloperProfileIds,
            planned_start_at: node.plannedStartAt?.toISOString() ?? null,
            estimated_minutes: node.estimatedMinutes,
            estimate_source: node.estimateSource,
          },
    existing: node,
  };
}

function isOperation<T extends GraphOperationInput["op"]>(op: T) {
  return (operation: GraphOperationInput): operation is Extract<GraphOperationInput, { op: T }> =>
    operation.op === op;
}

function operationPath(input: GraphMutationInput, operationId: string): string {
  return `/operations/${input.operations.findIndex((operation) => operation.op_id === operationId)}`;
}

function referenceError(input: GraphMutationInput, operationId: string, ref: string) {
  return graphError(421008, 400, "graph reference not found", operationPath(input, operationId), {
    op_id: operationId,
    ref,
  });
}

function conflictAt(index: number, operation: GraphOperationInput, reason: string) {
  return graphError(421008, 400, "conflicting graph operations", `/operations/${index}`, {
    op_id: operation.op_id,
    reason,
  });
}
