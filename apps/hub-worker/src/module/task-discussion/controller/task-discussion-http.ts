import type {
  NodeCommentsBatchView,
  TaskNodeCommentView,
  TaskNodeCommentWithAuthorView,
} from "../app/dto";
import type { NodeCommentRow } from "../domain/store";
import type { TaskNodeComment } from "../domain/task-node-comment";
import type { NodeCommentsBatch } from "../service/task-discussion-service";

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

export function presentCommentBatch(batch: NodeCommentsBatch): NodeCommentsBatchView {
  return {
    items: batch.items.map((item) => ({
      node_ref: item.nodeRef,
      comments: item.comments.map((row) => presentCommentWithAuthor(row, item.nodeRef)),
    })),
  };
}

export function presentCommentWithAuthor(
  row: NodeCommentRow,
  nodeRef: string,
): TaskNodeCommentWithAuthorView {
  return {
    ...presentComment(row.comment, nodeRef),
    developer_profile: {
      id: row.author.id,
      name: row.author.name,
      avatar_uri: row.author.avatarUrl,
    },
  };
}
