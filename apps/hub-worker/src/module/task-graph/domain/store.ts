import type { DeliveryRequest } from "../../delivery-request/domain/delivery-request";
import type { VersionPayload } from "../../delivery-request/domain/version-payload";
import type { DependencyEdge, TaskNode } from "./task-graph";
export interface TaskGraphSnapshot {
  request: DeliveryRequest;
  nodes: TaskNode[];
  edges: DependencyEdge[];
}
export interface ExecutionPatch {
  status?: TaskNode["status"];
  priority?: TaskNode["priority"];
  plannedStartAt?: Date | null;
  assigneeDeveloperProfileIds?: string[];
}
export interface TaskGraphStore {
  loadGraph(requestId: string): Promise<TaskGraphSnapshot | null>;
  publish(requestId: string, payload: VersionPayload, now: Date): Promise<void>;
  updateExecution(
    requestId: string,
    nodeRef: string,
    patch: ExecutionPatch,
    now: Date,
  ): Promise<string>;
}
