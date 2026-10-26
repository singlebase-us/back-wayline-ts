import { and, asc, eq, gt, inArray, or, sql } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { deliveryRequests } from "../../delivery-request/domain/delivery-request";
import { taskNodeIdentities } from "../../task-execution/domain/task-execution";
import { developerProfiles } from "../../developer-profile/domain/developer-profile";
import type {
  CommentListQuery,
  NodeCommentRow,
  TaskDiscussionStore,
  TaskNodeContext,
  TaskNodeRefContext,
} from "../domain/store";
import { taskNodeComments, type TaskNodeComment } from "../domain/task-node-comment";

export class PostgresTaskDiscussionStore implements TaskDiscussionStore {
  constructor(private readonly database: PostgresDatabaseProvider) {}

  async findNode(deliveryRequestId: string, nodeRef: string): Promise<TaskNodeContext | null> {
    return await this.readNode(deliveryRequestId, nodeRef, false);
  }

  async lockNode(deliveryRequestId: string, nodeRef: string): Promise<TaskNodeContext | null> {
    return await this.readNode(deliveryRequestId, nodeRef, true);
  }

  async createComment(comment: TaskNodeComment): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database.insert(taskNodeComments).values(comment);
      await database
        .update(taskNodeIdentities)
        .set({ commentCount: sql`${taskNodeIdentities.commentCount} + 1` })
        .where(eq(taskNodeIdentities.id, comment.taskNodeId));
    });
  }

  async listComments(taskNodeId: string, query: CommentListQuery): Promise<TaskNodeComment[]> {
    return await this.database.withDatabase(async (database) => {
      const conditions = [
        eq(taskNodeComments.taskNodeId, taskNodeId),
        eq(taskNodeComments.isDeleted, false),
      ];
      if (query.cursor) {
        conditions.push(
          or(
            gt(taskNodeComments.createdAt, query.cursor.createdAt),
            and(
              eq(taskNodeComments.createdAt, query.cursor.createdAt),
              gt(taskNodeComments.id, query.cursor.id),
            ),
          )!,
        );
      }
      return await database
        .select()
        .from(taskNodeComments)
        .where(and(...conditions))
        .orderBy(asc(taskNodeComments.createdAt), asc(taskNodeComments.id))
        .limit(query.limit);
    });
  }

  async listCommentsForNodes(taskNodeIds: string[]): Promise<NodeCommentRow[]> {
    if (taskNodeIds.length === 0) return [];
    return await this.database.withDatabase(async (database) => {
      return (
        await database
          .select({
            taskNodeId: taskNodeComments.taskNodeId,
            comment: taskNodeComments,
            authorId: developerProfiles.id,
            authorName: developerProfiles.name,
            authorAvatarUrl: developerProfiles.avatarUrl,
          })
          .from(taskNodeComments)
          .innerJoin(
            developerProfiles,
            eq(taskNodeComments.developerProfileId, developerProfiles.id),
          )
          .where(
            and(
              inArray(taskNodeComments.taskNodeId, taskNodeIds),
              eq(taskNodeComments.isDeleted, false),
            ),
          )
          .orderBy(asc(taskNodeComments.createdAt), asc(taskNodeComments.id))
      ).map((row) => ({
        taskNodeId: row.taskNodeId,
        comment: row.comment,
        author: { id: row.authorId, name: row.authorName, avatarUrl: row.authorAvatarUrl },
      }));
    });
  }

  async findNodes(deliveryRequestId: string, nodeRefs: string[]): Promise<TaskNodeRefContext[]> {
    if (nodeRefs.length === 0) return [];
    return await this.database.withDatabase(async (database) =>
      database
        .select({
          taskNodeId: taskNodeIdentities.id,
          nodeRef: taskNodeIdentities.nodeRef,
          organizationId: deliveryRequests.organizationId,
        })
        .from(taskNodeIdentities)
        .innerJoin(deliveryRequests, eq(taskNodeIdentities.deliveryRequestId, deliveryRequests.id))
        .where(
          and(
            eq(taskNodeIdentities.deliveryRequestId, deliveryRequestId),
            inArray(taskNodeIdentities.nodeRef, nodeRefs),
            eq(deliveryRequests.isDeleted, false),
          ),
        ),
    );
  }

  private async readNode(
    deliveryRequestId: string,
    nodeRef: string,
    lock: boolean,
  ): Promise<TaskNodeContext | null> {
    return await this.database.withDatabase(async (database) => {
      if (lock) {
        // Match publication's aggregate-before-node lock ordering.
        await database
          .select({ id: deliveryRequests.id })
          .from(deliveryRequests)
          .where(eq(deliveryRequests.id, deliveryRequestId))
          .for("update");
      }
      const query = database
        .select({
          taskNodeId: taskNodeIdentities.id,
          organizationId: deliveryRequests.organizationId,
        })
        .from(taskNodeIdentities)
        .innerJoin(deliveryRequests, eq(taskNodeIdentities.deliveryRequestId, deliveryRequests.id))
        .where(
          and(
            eq(taskNodeIdentities.deliveryRequestId, deliveryRequestId),
            eq(taskNodeIdentities.nodeRef, nodeRef),
            eq(deliveryRequests.isDeleted, false),
          ),
        );
      const rows = lock ? await query.for("update").limit(1) : await query.limit(1);
      return rows[0] ?? null;
    });
  }
}
