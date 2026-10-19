import {
  afterCursor,
  compareAscendingPage,
  type HubState,
} from "../../shared/infra/in-memory-hub-state";
import type { CommentListQuery, TaskDiscussionStore, TaskNodeContext } from "../domain/store";
import type { TaskNodeComment } from "../domain/task-node-comment";

export class InMemoryTaskDiscussionStore implements TaskDiscussionStore {
  constructor(private readonly state: HubState) {}

  async findNode(deliveryRequestId: string, nodeRef: string): Promise<TaskNodeContext | null> {
    const request = this.state.deliveryRequests.find(
      (candidate) => candidate.id === deliveryRequestId && !candidate.isDeleted,
    );
    if (!request) return null;
    const node = this.state.taskNodes.find(
      (candidate) =>
        candidate.deliveryRequestId === deliveryRequestId &&
        candidate.nodeRef === nodeRef &&
        !candidate.isDeleted,
    );
    return node ? { taskNodeId: node.id, organizationId: request.organizationId } : null;
  }

  async lockNode(deliveryRequestId: string, nodeRef: string): Promise<TaskNodeContext | null> {
    return await this.findNode(deliveryRequestId, nodeRef);
  }

  async createComment(comment: TaskNodeComment): Promise<void> {
    this.state.taskNodeComments.push(structuredClone(comment));
  }

  async listComments(taskNodeId: string, query: CommentListQuery): Promise<TaskNodeComment[]> {
    return this.state.taskNodeComments
      .filter(
        (comment) =>
          comment.taskNodeId === taskNodeId &&
          !comment.isDeleted &&
          afterCursor(comment, query.cursor),
      )
      .sort(compareAscendingPage)
      .slice(0, query.limit)
      .map((comment) => structuredClone(comment));
  }
}
