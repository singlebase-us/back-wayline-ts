import type { PageCursor } from "@wayline/common/pagination";
import type { TaskNodeComment } from "./task-node-comment";

export interface CommentListQuery {
  limit: number;
  cursor?: PageCursor;
}

export interface TaskNodeContext {
  taskNodeId: string;
  organizationId: string;
}

export interface TaskNodeRefContext extends TaskNodeContext {
  nodeRef: string;
}

export interface TaskCommentAuthor {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface NodeCommentRow {
  taskNodeId: string;
  comment: TaskNodeComment;
  author: TaskCommentAuthor;
}

export interface TaskDiscussionStore {
  findNode(deliveryRequestId: string, nodeRef: string): Promise<TaskNodeContext | null>;
  lockNode(deliveryRequestId: string, nodeRef: string): Promise<TaskNodeContext | null>;
  findNodes(deliveryRequestId: string, nodeRefs: string[]): Promise<TaskNodeRefContext[]>;
  createComment(comment: TaskNodeComment): Promise<void>;
  listComments(taskNodeId: string, query: CommentListQuery): Promise<TaskNodeComment[]>;
  listCommentsForNodes(taskNodeIds: string[]): Promise<NodeCommentRow[]>;
}
