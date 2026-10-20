import { desc, eq } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { agentAnalysisResults, type AgentAnalysisResult } from "../domain/analysis-result";
import type { AgentAnalysisResultRepository } from "../domain/repository";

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
        .where(eq(agentAnalysisResults.id, id))
        .limit(1);
      return rows[0] ? toDomain(rows[0]) : null;
    });
  }

  async listByDeliveryRequest(
    deliveryRequestId: string,
    limit: number,
  ): Promise<AgentAnalysisResult[]> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(agentAnalysisResults)
        .where(eq(agentAnalysisResults.deliveryRequestId, deliveryRequestId))
        .orderBy(desc(agentAnalysisResults.createdAt), desc(agentAnalysisResults.id))
        .limit(limit);
      return rows.map(toDomain);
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
