import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import {
  agentAnalysisResults,
  type AgentAnalysisResult,
  type AgentAnalysisResultPatch,
} from "../domain/analysis-result";
import type {
  AgentAnalysisResultListQuery,
  AgentAnalysisResultRepository,
} from "../domain/repository";

export class PostgresAgentAnalysisResultRepository implements AgentAnalysisResultRepository {
  constructor(private readonly database: PostgresDatabaseProvider) {}

  async create(result: AgentAnalysisResult): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database.insert(agentAnalysisResults).values(result);
    });
  }

  async findById(id: string): Promise<AgentAnalysisResult | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(agentAnalysisResults)
        .where(and(eq(agentAnalysisResults.id, id), isNull(agentAnalysisResults.deletedAt)))
        .limit(1);
      return rows[0] ? toDomain(rows[0]) : null;
    });
  }

  async list(query: AgentAnalysisResultListQuery): Promise<AgentAnalysisResult[]> {
    return await this.database.withDatabase(async (database) => {
      const conditions = [isNull(agentAnalysisResults.deletedAt)];
      if (query.organizationId) {
        conditions.push(eq(agentAnalysisResults.organizationId, query.organizationId));
      }
      if (query.deliveryRequestId) {
        conditions.push(eq(agentAnalysisResults.deliveryRequestId, query.deliveryRequestId));
      }
      if (query.cursor) {
        conditions.push(
          or(
            lt(agentAnalysisResults.createdAt, query.cursor.createdAt),
            and(
              eq(agentAnalysisResults.createdAt, query.cursor.createdAt),
              lt(agentAnalysisResults.id, query.cursor.id),
            ),
          )!,
        );
      }
      const rows = await database
        .select()
        .from(agentAnalysisResults)
        .where(and(...conditions))
        .orderBy(desc(agentAnalysisResults.createdAt), desc(agentAnalysisResults.id))
        .limit(query.limit);
      return rows.map(toDomain);
    });
  }

  async update(
    id: string,
    patch: AgentAnalysisResultPatch,
    updatedAt: Date,
  ): Promise<AgentAnalysisResult | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(agentAnalysisResults)
        .set({ ...patch, updatedAt })
        .where(and(eq(agentAnalysisResults.id, id), isNull(agentAnalysisResults.deletedAt)))
        .returning();
      return rows[0] ? toDomain(rows[0]) : null;
    });
  }

  async softDelete(id: string, deletedAt: Date): Promise<boolean> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(agentAnalysisResults)
        .set({ deletedAt, updatedAt: deletedAt })
        .where(and(eq(agentAnalysisResults.id, id), isNull(agentAnalysisResults.deletedAt)))
        .returning({ id: agentAnalysisResults.id });
      return rows.length > 0;
    });
  }
}

function toDomain(row: typeof agentAnalysisResults.$inferSelect): AgentAnalysisResult {
  const base = {
    id: row.id,
    organizationId: row.organizationId,
    deliveryRequestId: row.deliveryRequestId,
    deliveryRequestRevisionNumber: row.deliveryRequestRevisionNumber,
    baseGraphRevision: row.baseGraphRevision,
    promptId: row.promptId,
    inputText: row.inputText,
    outputText: row.outputText,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
  if (row.resultType === "graph_document" && row.graphDocumentPayload) {
    return {
      ...base,
      resultType: row.resultType,
      graphDocumentPayload: row.graphDocumentPayload,
      graphMutationPayload: null,
    };
  }
  if (row.resultType === "graph_mutation" && row.graphMutationPayload) {
    return {
      ...base,
      resultType: row.resultType,
      graphDocumentPayload: null,
      graphMutationPayload: row.graphMutationPayload,
    };
  }
  throw new Error(`invalid persisted Agent analysis result: ${row.id}`);
}
