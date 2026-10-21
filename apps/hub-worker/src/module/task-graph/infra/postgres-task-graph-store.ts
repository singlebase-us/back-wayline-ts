import { and, asc, eq, inArray } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { deliveryRequests } from "../../delivery-request/domain/delivery-request";
import type { VersionPayload } from "../../delivery-request/domain/version-payload";
import { taskGraphErrors as errors } from "../domain/error";
import {
  dependencyEdges,
  taskNodes,
  taskNodeDeveloperAssignments as assignments,
} from "../domain/task-graph";
import type { ExecutionPatch, TaskGraphStore } from "../domain/store";
export class PostgresTaskGraphStore implements TaskGraphStore {
  constructor(private readonly provider: PostgresDatabaseProvider) {}
  async loadGraph(requestId: string) {
    return this.provider.withDatabase(async (db) => {
      const request = (
        await db
          .select()
          .from(deliveryRequests)
          .where(and(eq(deliveryRequests.id, requestId), eq(deliveryRequests.isDeleted, false)))
      )[0];
      if (!request) return null;
      const records = await db
        .select()
        .from(taskNodes)
        .where(and(eq(taskNodes.deliveryRequestId, requestId), eq(taskNodes.isDeleted, false)))
        .orderBy(asc(taskNodes.nodeRef));
      const owners = records.length
        ? await db
            .select()
            .from(assignments)
            .where(
              inArray(
                assignments.taskNodeId,
                records.map((node) => node.id),
              ),
            )
        : [];
      const nodes = records.map((node) => ({
        ...node,
        assigneeDeveloperProfileIds: owners
          .filter((owner) => owner.taskNodeId === node.id)
          .map((owner) => owner.developerProfileId)
          .sort(),
      }));
      const edges = await db
        .select()
        .from(dependencyEdges)
        .where(
          and(
            eq(dependencyEdges.deliveryRequestId, requestId),
            eq(dependencyEdges.isDeleted, false),
          ),
        )
        .orderBy(asc(dependencyEdges.edgeRef));
      return { request, nodes, edges };
    });
  }
  async publish(requestId: string, payload: VersionPayload, now: Date): Promise<void> {
    await this.provider.withDatabase(async (db) => {
      const oldNodes = await db
        .select()
        .from(taskNodes)
        .where(eq(taskNodes.deliveryRequestId, requestId));
      const oldEdges = await db
        .select()
        .from(dependencyEdges)
        .where(eq(dependencyEdges.deliveryRequestId, requestId));
      const nodesByRef = new Map(oldNodes.map((node) => [node.nodeRef, node]));
      const edgesByRef = new Map(oldEdges.map((edge) => [edge.edgeRef, edge]));
      for (const node of payload.graph.nodes) {
        if (nodesByRef.has(node.ref) && nodesByRef.get(node.ref)!.nodeType !== node.type)
          throw errors.conflict;
      }
      // The aggregate lock serializes publication. Deactivate first to support replacing the summary and edge endpoint swaps.
      await db
        .update(dependencyEdges)
        .set({ isDeleted: true, updatedAt: now })
        .where(
          and(
            eq(dependencyEdges.deliveryRequestId, requestId),
            eq(dependencyEdges.isDeleted, false),
          ),
        );
      await db
        .update(taskNodes)
        .set({ isDeleted: true, updatedAt: now })
        .where(and(eq(taskNodes.deliveryRequestId, requestId), eq(taskNodes.isDeleted, false)));
      const ids = new Map<string, string>();
      for (const node of payload.graph.nodes) {
        const existing = nodesByRef.get(node.ref);
        const id = existing?.id ?? crypto.randomUUID();
        ids.set(node.ref, id);
        const contract = {
          title: node.attributes.title,
          description: node.type === "task" ? node.attributes.description : "",
          estimatedMinutes: node.type === "task" ? node.attributes.estimated_minutes : null,
          estimateSource: node.type === "task" ? node.attributes.estimate_source : null,
          isDeleted: false,
          updatedAt: now,
        };
        if (existing) await db.update(taskNodes).set(contract).where(eq(taskNodes.id, id));
        else
          await db.insert(taskNodes).values({
            ...contract,
            id,
            deliveryRequestId: requestId,
            nodeRef: node.ref,
            nodeType: node.type,
            status: node.type === "task" ? "not_started" : null,
            priority: node.type === "task" ? "medium" : null,
            createdAt: now,
          });
      }
      for (const edge of payload.graph.edges) {
        const existing = edgesByRef.get(edge.ref);
        const contract = {
          predecessorTaskNodeId: ids.get(edge.source)!,
          successorTaskNodeId: ids.get(edge.target)!,
          isDeleted: false,
          updatedAt: now,
        };
        if (existing)
          await db.update(dependencyEdges).set(contract).where(eq(dependencyEdges.id, existing.id));
        else
          await db.insert(dependencyEdges).values({
            ...contract,
            id: crypto.randomUUID(),
            deliveryRequestId: requestId,
            edgeRef: edge.ref,
            createdAt: now,
          });
      }
    });
  }
  async updateExecution(
    requestId: string,
    nodeRef: string,
    patch: ExecutionPatch,
    now: Date,
  ): Promise<string> {
    return this.provider.withDatabase(async (db) => {
      const { assigneeDeveloperProfileIds, ...fields } = patch;
      const rows = await db
        .update(taskNodes)
        .set({ ...fields, updatedAt: now })
        .where(
          and(
            eq(taskNodes.deliveryRequestId, requestId),
            eq(taskNodes.nodeRef, nodeRef),
            eq(taskNodes.nodeType, "task"),
            eq(taskNodes.isDeleted, false),
          ),
        )
        .returning({ id: taskNodes.id });
      if (!rows[0]) throw errors.notFound;
      if (assigneeDeveloperProfileIds !== undefined) {
        await db.delete(assignments).where(eq(assignments.taskNodeId, rows[0].id));
        if (assigneeDeveloperProfileIds.length)
          await db.insert(assignments).values(
            assigneeDeveloperProfileIds.map((id) => ({
              taskNodeId: rows[0]!.id,
              developerProfileId: id,
              createdAt: now,
            })),
          );
      }
      return rows[0].id;
    });
  }
}
