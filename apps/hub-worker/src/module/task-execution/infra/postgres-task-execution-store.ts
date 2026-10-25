import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { taskExecutionErrors as errors } from "../domain/error";
import type { ExecutionPatch, ExecutionUpdateResult, TaskExecutionStore } from "../domain/store";
import {
  taskNodeExecutionStates as executions,
  taskNodeIdentities as identities,
} from "../domain/task-execution";

export class PostgresTaskExecutionStore implements TaskExecutionStore {
  constructor(private readonly provider: PostgresDatabaseProvider) {}

  async registerNodes(
    requestId: string,
    nodes: Parameters<TaskExecutionStore["registerNodes"]>[1],
    now: Date,
  ) {
    if (!nodes.length) return;
    await this.provider.withDatabase(async (db) => {
      await db
        .insert(identities)
        .values(
          nodes.map((node) => ({
            id: crypto.randomUUID(),
            deliveryRequestId: requestId,
            nodeRef: node.ref,
            nodeType: node.type,
            commentCount: 0,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .onConflictDoNothing({ target: [identities.deliveryRequestId, identities.nodeRef] });
      const registered = await db
        .select({ id: identities.id, ref: identities.nodeRef, type: identities.nodeType })
        .from(identities)
        .where(
          and(
            eq(identities.deliveryRequestId, requestId),
            inArray(
              identities.nodeRef,
              nodes.map((node) => node.ref),
            ),
          ),
        );
      const expectedTypes = new Map(nodes.map((node) => [node.ref, node.type]));
      if (
        registered.length !== nodes.length ||
        registered.some((node) => expectedTypes.get(node.ref) !== node.type)
      )
        throw errors.conflict;
      const tasks = registered.filter((node) => node.type === "task");
      if (tasks.length)
        await db
          .insert(executions)
          .values(
            tasks.map((node) => ({
              taskNodeId: node.id,
              status: "not_started" as const,
              priority: "medium" as const,
              assigneeDeveloperProfileIds: [],
              lockVersion: 0,
              createdAt: now,
              updatedAt: now,
            })),
          )
          .onConflictDoNothing({ target: executions.taskNodeId });
    });
  }

  async list(requestId: string, nodeRefs: readonly string[]) {
    if (!nodeRefs.length) return [];
    return this.provider.withDatabase(async (db) => {
      const rows = await db
        .select({ identity: identities, execution: executions })
        .from(identities)
        .innerJoin(executions, eq(executions.taskNodeId, identities.id))
        .where(
          and(
            eq(identities.deliveryRequestId, requestId),
            inArray(identities.nodeRef, [...nodeRefs]),
          ),
        )
        .orderBy(asc(identities.nodeRef));
      return rows.map((row) => ({
        ...row,
        execution: {
          ...row.execution,
          assigneeDeveloperProfileIds: [...row.execution.assigneeDeveloperProfileIds].sort(),
        },
      }));
    });
  }

  async commentCounts(requestId: string, nodeRefs: string[]) {
    if (!nodeRefs.length) return new Map<string, number>();
    return this.provider.withDatabase(async (db) => {
      const rows = await db
        .select({ ref: identities.nodeRef, count: identities.commentCount })
        .from(identities)
        .where(
          and(eq(identities.deliveryRequestId, requestId), inArray(identities.nodeRef, nodeRefs)),
        );
      return new Map(rows.map((row) => [row.ref, row.count]));
    });
  }

  async update(
    requestId: string,
    nodeRef: string,
    expectedLockVersion: number,
    patch: ExecutionPatch,
    now: Date,
  ): Promise<ExecutionUpdateResult> {
    return this.provider.withDatabase(async (db) => {
      const identity = (
        await db
          .select()
          .from(identities)
          .where(
            and(
              eq(identities.deliveryRequestId, requestId),
              eq(identities.nodeRef, nodeRef),
              eq(identities.nodeType, "task"),
            ),
          )
          .limit(1)
      )[0];
      if (!identity) return { kind: "not_found" };
      const rows = await db
        .update(executions)
        .set({
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
          ...(patch.plannedStartAt !== undefined ? { plannedStartAt: patch.plannedStartAt } : {}),
          ...(patch.assigneeDeveloperProfileIds !== undefined
            ? { assigneeDeveloperProfileIds: [...patch.assigneeDeveloperProfileIds].sort() }
            : {}),
          lockVersion: sql`${executions.lockVersion} + 1`,
          updatedAt: now,
        })
        .where(
          and(
            eq(executions.taskNodeId, identity.id),
            eq(executions.lockVersion, expectedLockVersion),
          ),
        )
        .returning();
      return rows[0] ? { kind: "updated", identity, execution: rows[0] } : { kind: "conflict" };
    });
  }
}
