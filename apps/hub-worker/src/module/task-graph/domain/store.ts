import type { DeliveryRequest } from "../../delivery-request/domain/delivery-request";
import type { GraphMutationPlan } from "./graph";
import type { DependencyEdge, GraphMutationRecord, TaskNode } from "./task-graph";

export interface TaskGraphSnapshot {
  request: DeliveryRequest;
  nodes: TaskNode[];
  edges: DependencyEdge[];
}

export interface PersistGraphMutation {
  plan: GraphMutationPlan;
  currentNodes: TaskNode[];
  mutation: GraphMutationRecord;
  resultingRevision: number;
  updatedAt: Date;
}

export interface GraphMutationStore {
  loadGraph(deliveryRequestId: string): Promise<TaskGraphSnapshot | null>;
  lockGraph(deliveryRequestId: string): Promise<TaskGraphSnapshot | null>;
  findMutation(mutationId: string): Promise<GraphMutationRecord | null>;
  persistMutation(input: PersistGraphMutation): Promise<void>;
}
