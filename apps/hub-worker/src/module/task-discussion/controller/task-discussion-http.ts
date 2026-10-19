import type { TaskNodeCommentView } from "../app/dto";
import type { TaskNodeComment } from "../domain/task-node-comment";

export function presentComment(comment: TaskNodeComment, nodeRef: string): TaskNodeCommentView {
  return {
    id: comment.id,
    node_ref: nodeRef,
    user_id: comment.userId,
    content: comment.content,
    created_at: comment.createdAt.toISOString(),
    updated_at: comment.updatedAt.toISOString(),
  };
}
