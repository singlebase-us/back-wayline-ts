import type { AgentAnalysisResult } from "./analysis-result";

export interface AgentAnalysisResultRepository {
  create(result: AgentAnalysisResult): Promise<void>;
  findById(id: string): Promise<AgentAnalysisResult | null>;
  listByDeliveryRequest(deliveryRequestId: string, limit: number): Promise<AgentAnalysisResult[]>;
}
