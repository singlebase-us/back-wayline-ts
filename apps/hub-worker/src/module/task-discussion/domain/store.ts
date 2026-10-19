import type { PageCursor } from "../../shared/domain/pagination";
import type { TaskNodeComment } from "./task-node-comment";

export interface CommentListQuery {
  limit: number;
  cursor?: PageCursor;
}

export interface TaskNodeContext {
  taskNodeId: string;
  organizationId: string;
}

export interface TaskDiscussionStore {
  findNode(deliveryRequestId: string, nodeRef: string): Promise<TaskNodeContext | null>;
  lockNode(deliveryRequestId: string, nodeRef: string): Promise<TaskNodeContext | null>;
  createComment(comment: TaskNodeComment): Promise<void>;
  listComments(taskNodeId: string, query: CommentListQuery): Promise<TaskNodeComment[]>;
}
