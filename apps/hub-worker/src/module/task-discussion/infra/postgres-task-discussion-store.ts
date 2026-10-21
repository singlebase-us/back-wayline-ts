import { and, asc, eq, gt, or, sql } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { deliveryRequests } from "../../delivery-request/domain/delivery-request";
import { taskNodeIdentities } from "../../task-execution/domain/task-execution";
import type { CommentListQuery, TaskDiscussionStore, TaskNodeContext } from "../domain/store";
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
