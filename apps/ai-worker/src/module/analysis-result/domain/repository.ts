import type { PageCursor } from "@wayline/common/pagination";
import type { AgentAnalysisResult, AgentAnalysisResultPatch } from "./analysis-result";

export interface AgentAnalysisResultListQuery {
  limit: number;
  cursor?: PageCursor;
  organizationId?: string;
  deliveryRequestId?: string;
}

export interface AgentAnalysisResultRepository {
  create(result: AgentAnalysisResult): Promise<void>;
  findById(id: string): Promise<AgentAnalysisResult | null>;
  list(query: AgentAnalysisResultListQuery): Promise<AgentAnalysisResult[]>;
  update(
    id: string,
    patch: AgentAnalysisResultPatch,
    updatedAt: Date,
  ): Promise<AgentAnalysisResult | null>;
  softDelete(id: string, deletedAt: Date): Promise<boolean>;
}
