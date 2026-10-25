import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { PageCursor } from "@wayline/common/pagination";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { deliveryRequests, type DeliveryRequest } from "../domain/delivery-request";
import {
  deliveryRequestVersions as versions,
  deliveryRequestChanges as changes,
  deliveryRequestEditLeases as leases,
  type DeliveryRequestVersion,
  type DeliveryRequestChange,
  type EditLease,
} from "../domain/workflow";
import type { WorkflowStore } from "../domain/workflow-store";
import { normalizeVersionPayload, payloadHash } from "../domain/version-payload";
export class PostgresWorkflowStore implements WorkflowStore {
  constructor(private readonly provider: PostgresDatabaseProvider) {}
  async now(): Promise<Date> {
    return this.provider.withDatabase(async (db) => {
      const result = await db.execute<{ now: string }>(sql`select clock_timestamp() as now`);
      return new Date(result.rows[0]!.now);
    });
  }
  async insertVersion(version: DeliveryRequestVersion): Promise<void> {
    await this.provider.withDatabase(async (db) => {
      await db.insert(versions).values(version);
    });
  }
  async findVersion(requestId: string, versionId: string) {
    return this.provider.withDatabase(async (db) => {
      const version = (
        await db
          .select()
          .from(versions)
          .where(and(eq(versions.id, versionId), eq(versions.deliveryRequestId, requestId)))
          .limit(1)
      )[0];
      return version ? normalizeVersion(version) : null;
    });
  }
  async findAnalysisVersion(analysisId: string) {
    return this.provider.withDatabase(async (db) => {
      const version = (
        await db
          .select()
          .from(versions)
          .where(eq(versions.sourceAgentAnalysisId, analysisId))
          .limit(1)
      )[0];
      return version ? normalizeVersion(version) : null;
    });
  }
  async listVersions(requestId: string, query: { limit: number; cursor?: PageCursor }) {
    return this.provider.withDatabase(async (db) => {
      return db
        .select({
          id: versions.id,
          deliveryRequestId: versions.deliveryRequestId,
          contentHash: versions.contentHash,
          name: versions.name,
          description: versions.description,
          isAutosaved: versions.isAutosaved,
          sourceAgentAnalysisId: versions.sourceAgentAnalysisId,
          createdByType: versions.createdByType,
          createdById: versions.createdById,
          createdAt: versions.createdAt,
        })
        .from(versions)
        .where(
          and(
            eq(versions.deliveryRequestId, requestId),
            query.cursor
              ? or(
                  lt(versions.createdAt, query.cursor.createdAt),
                  and(
                    eq(versions.createdAt, query.cursor.createdAt),
                    lt(versions.id, query.cursor.id),
                  ),
                )
              : undefined,
          ),
        )
        .orderBy(desc(versions.createdAt), desc(versions.id))
        .limit(query.limit);
    });
  }
  async updateRequest(request: DeliveryRequest): Promise<void> {
    await this.provider.withDatabase(async (db) => {
      await db
        .update(deliveryRequests)
        .set({
          currentVersionId: request.currentVersionId,
          publishedVersionId: request.publishedVersionId,
          title: request.title,
          description: request.description,
          status: request.status,
          lockVersion: request.lockVersion,
          updatedAt: request.updatedAt,
        })
        .where(eq(deliveryRequests.id, request.id));
    });
  }
  async findLease(requestId: string) {
    return this.provider.withDatabase(
      async (db) =>
        (
          await db.select().from(leases).where(eq(leases.deliveryRequestId, requestId)).limit(1)
        )[0] ?? null,
    );
  }
  async saveLease(lease: EditLease): Promise<void> {
    await this.provider.withDatabase(async (db) => {
      await db
        .insert(leases)
        .values(lease)
        .onConflictDoUpdate({ target: leases.deliveryRequestId, set: lease });
    });
  }
  async deleteLease(requestId: string): Promise<void> {
    await this.provider.withDatabase(async (db) => {
      await db.delete(leases).where(eq(leases.deliveryRequestId, requestId));
    });
  }
  async findChange(requestId: string, changeId: string) {
    return this.provider.withDatabase(
      async (db) =>
        (
          await db
            .select()
            .from(changes)
            .where(and(eq(changes.id, changeId), eq(changes.deliveryRequestId, requestId)))
            .limit(1)
        )[0] ?? null,
    );
  }
  async findOpenChange(requestId: string) {
    return this.provider.withDatabase(
      async (db) =>
        (
          await db
            .select()
            .from(changes)
            .where(
              and(
                eq(changes.deliveryRequestId, requestId),
                inArray(changes.status, ["waiting_review", "changes_requested"]),
              ),
            )
            .limit(1)
        )[0] ?? null,
    );
  }
  async listChanges(requestId: string, query: { limit: number; cursor?: PageCursor }) {
    return this.provider.withDatabase(async (db) =>
      db
        .select()
        .from(changes)
        .where(
          and(
            eq(changes.deliveryRequestId, requestId),
            query.cursor
              ? or(
                  lt(changes.createdAt, query.cursor.createdAt),
                  and(
                    eq(changes.createdAt, query.cursor.createdAt),
                    lt(changes.id, query.cursor.id),
                  ),
                )
              : undefined,
          ),
        )
        .orderBy(desc(changes.createdAt), desc(changes.id))
        .limit(query.limit),
    );
  }
  async insertChange(change: DeliveryRequestChange): Promise<void> {
    await this.provider.withDatabase(async (db) => {
      await db.insert(changes).values(change);
    });
  }
  async updateChange(change: DeliveryRequestChange): Promise<void> {
    await this.provider.withDatabase(async (db) => {
      await db.update(changes).set(change).where(eq(changes.id, change.id));
    });
  }
}

async function normalizeVersion(version: DeliveryRequestVersion): Promise<DeliveryRequestVersion> {
  const raw = version.versionPayload as unknown as { schema_version?: unknown };
  const versionPayload = normalizeVersionPayload(version.versionPayload);
  // Rows already stored in the current format keep their persisted hash; only legacy payloads that
  // normalize into a different byte form need a recompute.
  if (raw.schema_version === "task-graph-version/v1") return { ...version, versionPayload };
  return { ...version, versionPayload, contentHash: await payloadHash(versionPayload) };
}
