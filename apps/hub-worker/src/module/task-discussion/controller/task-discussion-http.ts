import type { TaskNodeCommentView } from "../app/dto";
import type { TaskNodeComment } from "../domain/task-node-comment";

export function presentComment(comment: TaskNodeComment, nodeRef: string): TaskNodeCommentView {
  return {
    id: comment.id,
    node_ref: nodeRef,
    developer_profile_id: comment.developerProfileId,
    content: comment.content,
    created_at: comment.createdAt.toISOString(),
    updated_at: comment.updatedAt.toISOString(),
  };
}
