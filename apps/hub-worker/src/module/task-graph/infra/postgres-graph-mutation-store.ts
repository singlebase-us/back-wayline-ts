import { and, asc, eq, inArray } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { deliveryRequests } from "../../delivery-request/domain/delivery-request";
import {
  dependencyEdges,
  graphMutations,
  taskGraphDrafts,
  taskNodeDeveloperAssignments,
  taskNodes,
  type GraphMutationRecord,
  type TaskGraphDraft,
} from "../domain/task-graph";
import { materializeGraphCreates } from "../domain/persistence-plan";
import type { GraphMutationStore, PersistGraphMutation, TaskGraphSnapshot } from "../domain/store";

export class PostgresGraphMutationStore implements GraphMutationStore {
  constructor(private readonly database: PostgresDatabaseProvider) {}

  async loadGraph(deliveryRequestId: string): Promise<TaskGraphSnapshot | null> {
    return await this.readGraph(deliveryRequestId, false);
  }

  async lockGraph(deliveryRequestId: string): Promise<TaskGraphSnapshot | null> {
    return await this.readGraph(deliveryRequestId, true);
  }

  async findMutation(mutationId: string): Promise<GraphMutationRecord | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(graphMutations)
        .where(eq(graphMutations.id, mutationId))
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async persistMutation(input: PersistGraphMutation): Promise<void> {
    await this.database.withDatabase(async (database) => {
      const creates = materializeGraphCreates(
        input.plan,
        input.mutation.deliveryRequestId,
        input.currentNodes,
        input.updatedAt,
      );
      for (const edge of input.plan.deletedEdges) {
        await database
          .update(dependencyEdges)
          .set({ isDeleted: true, updatedAt: input.updatedAt })
          .where(and(eq(dependencyEdges.id, edge.id), eq(dependencyEdges.isDeleted, false)));
      }
      for (const node of input.plan.deletedNodes) {
        await database
          .update(taskNodes)
          .set({ isDeleted: true, updatedAt: input.updatedAt })
          .where(and(eq(taskNodes.id, node.id), eq(taskNodes.isDeleted, false)));
      }
      for (const update of input.plan.updatedNodes) {
        const { assigneeDeveloperProfileIds, ...nodePatch } = update.patch;
        await database
          .update(taskNodes)
          .set({ ...nodePatch, updatedAt: input.updatedAt })
          .where(and(eq(taskNodes.id, update.node.id), eq(taskNodes.isDeleted, false)));
        if (assigneeDeveloperProfileIds !== undefined) {
          await database
            .delete(taskNodeDeveloperAssignments)
            .where(eq(taskNodeDeveloperAssignments.taskNodeId, update.node.id));
          if (assigneeDeveloperProfileIds.length > 0) {
            await database.insert(taskNodeDeveloperAssignments).values(
              assigneeDeveloperProfileIds.map((developerProfileId) => ({
                taskNodeId: update.node.id,
                developerProfileId,
                createdAt: input.updatedAt,
              })),
            );
          }
        }
      }
      if (creates.nodes.length > 0) {
        await database.insert(taskNodes).values(
          creates.nodes.map((node) => {
            const { assigneeDeveloperProfileIds, ...record } = node;
            void assigneeDeveloperProfileIds;
            return record;
          }),
        );
        const assignments = creates.nodes.flatMap((node) =>
          node.assigneeDeveloperProfileIds.map((developerProfileId) => ({
            taskNodeId: node.id,
            developerProfileId,
            createdAt: input.updatedAt,
          })),
        );
        if (assignments.length > 0) {
          await database.insert(taskNodeDeveloperAssignments).values(assignments);
        }
      }
      if (creates.edges.length > 0) await database.insert(dependencyEdges).values(creates.edges);
      await database
        .update(deliveryRequests)
        .set({ graphRevision: input.resultingRevision, updatedAt: input.updatedAt })
        .where(
          and(
            eq(deliveryRequests.id, input.mutation.deliveryRequestId),
            eq(deliveryRequests.isDeleted, false),
          ),
        );
      await database.insert(graphMutations).values(input.mutation);
    });
  }

  async findDraft(deliveryRequestId: string): Promise<TaskGraphDraft | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(taskGraphDrafts)
        .where(eq(taskGraphDrafts.deliveryRequestId, deliveryRequestId))
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async lockDraft(deliveryRequestId: string): Promise<TaskGraphDraft | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(taskGraphDrafts)
        .where(eq(taskGraphDrafts.deliveryRequestId, deliveryRequestId))
        .for("update")
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async upsertDraft(draft: TaskGraphDraft): Promise<TaskGraphDraft> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .insert(taskGraphDrafts)
        .values(draft)
        .onConflictDoUpdate({
          target: taskGraphDrafts.deliveryRequestId,
          set: {
            baseGraphRevision: draft.baseGraphRevision,
            mutationPayload: draft.mutationPayload,
            updatedByAdminId: draft.updatedByAdminId,
            updatedAt: draft.updatedAt,
          },
        })
        .returning();
      const saved = rows[0];
      if (!saved) throw new Error("task graph draft upsert returned no row");
      return saved;
    });
  }

  async deleteDraft(deliveryRequestId: string): Promise<boolean> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .delete(taskGraphDrafts)
        .where(eq(taskGraphDrafts.deliveryRequestId, deliveryRequestId))
        .returning({ deliveryRequestId: taskGraphDrafts.deliveryRequestId });
      return rows.length > 0;
    });
  }

  private async readGraph(
    deliveryRequestId: string,
    lock: boolean,
  ): Promise<TaskGraphSnapshot | null> {
    return await this.database.withDatabase(async (database) => {
      const requestQuery = database
        .select()
        .from(deliveryRequests)
        .where(
          and(eq(deliveryRequests.id, deliveryRequestId), eq(deliveryRequests.isDeleted, false)),
        );
      const requestRows = lock
        ? await requestQuery.for("update").limit(1)
        : await requestQuery.limit(1);
      const request = requestRows[0];
      if (!request) return null;
      const nodeRecords = await database
        .select()
        .from(taskNodes)
        .where(
          and(eq(taskNodes.deliveryRequestId, deliveryRequestId), eq(taskNodes.isDeleted, false)),
        )
        .orderBy(asc(taskNodes.nodeRef));
      const assignments =
        nodeRecords.length === 0
          ? []
          : await database
              .select({
                taskNodeId: taskNodeDeveloperAssignments.taskNodeId,
                developerProfileId: taskNodeDeveloperAssignments.developerProfileId,
              })
              .from(taskNodeDeveloperAssignments)
              .where(
                inArray(
                  taskNodeDeveloperAssignments.taskNodeId,
                  nodeRecords.map((node) => node.id),
                ),
              )
              .orderBy(
                asc(taskNodeDeveloperAssignments.taskNodeId),
                asc(taskNodeDeveloperAssignments.developerProfileId),
              );
      const assigneeIdsByNodeId = new Map<string, string[]>();
      for (const assignment of assignments) {
        const ids = assigneeIdsByNodeId.get(assignment.taskNodeId) ?? [];
        ids.push(assignment.developerProfileId);
        assigneeIdsByNodeId.set(assignment.taskNodeId, ids);
      }
      const nodes = nodeRecords.map((node) => ({
        ...node,
        assigneeDeveloperProfileIds: assigneeIdsByNodeId.get(node.id) ?? [],
      }));
      const edges = await database
        .select()
        .from(dependencyEdges)
        .where(
          and(
            eq(dependencyEdges.deliveryRequestId, deliveryRequestId),
            eq(dependencyEdges.isDeleted, false),
          ),
        )
        .orderBy(asc(dependencyEdges.edgeRef));
      return { request, nodes, edges };
    });
  }
}
