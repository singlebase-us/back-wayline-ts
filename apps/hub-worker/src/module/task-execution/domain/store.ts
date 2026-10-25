import type { VersionPayload } from "../../delivery-request/domain/version-payload";
import type {
  TaskNodeExecutionState,
  TaskNodeIdentity,
  TaskNodeStatus,
  TaskPriority,
} from "./task-execution";

export interface ExecutionPatch {
  status?: TaskNodeStatus;
  priority?: TaskPriority;
  plannedStartAt?: Date | null;
  assigneeDeveloperProfileIds?: string[];
}

export type ExecutionUpdateResult =
  | { kind: "updated"; identity: TaskNodeIdentity; execution: TaskNodeExecutionState }
  | { kind: "not_found" }
  | { kind: "conflict" };

export interface TaskExecutionStore {
  registerNodes(
    requestId: string,
    nodes: VersionPayload["graph"]["nodes"],
    now: Date,
  ): Promise<void>;
  list(
    requestId: string,
    nodeRefs: readonly string[],
  ): Promise<Array<{ identity: TaskNodeIdentity; execution: TaskNodeExecutionState }>>;
  commentCounts(requestId: string, nodeRefs: string[]): Promise<Map<string, number>>;
  update(
    requestId: string,
    nodeRef: string,
    expectedLockVersion: number,
    patch: ExecutionPatch,
    now: Date,
  ): Promise<ExecutionUpdateResult>;
}
