import type { AgentAnalysisResult, AgentAnalysisResultPatch } from "../domain/analysis-result";
import type {
  AgentAnalysisResultListQuery,
  AgentAnalysisResultRepository,
} from "../domain/repository";

export class InMemoryAgentAnalysisResultRepository implements AgentAnalysisResultRepository {
  private readonly results: AgentAnalysisResult[] = [];

  async create(result: AgentAnalysisResult): Promise<void> {
    this.results.push(structuredClone(result));
  }

  async findById(id: string): Promise<AgentAnalysisResult | null> {
    return clone(this.results.find((item) => item.id === id && item.deletedAt === null));
  }

  async list(query: AgentAnalysisResultListQuery): Promise<AgentAnalysisResult[]> {
    return this.results
      .filter(
        (item) =>
          item.deletedAt === null &&
          (!query.organizationId || item.organizationId === query.organizationId) &&
          (!query.deliveryRequestId || item.deliveryRequestId === query.deliveryRequestId) &&
          (!query.cursor || beforeCursor(item, query.cursor)),
      )
      .sort(
        (left, right) =>
          right.createdAt.getTime() - left.createdAt.getTime() || right.id.localeCompare(left.id),
      )
      .slice(0, query.limit)
      .map((item) => structuredClone(item));
  }

  async update(
    id: string,
    patch: AgentAnalysisResultPatch,
    updatedAt: Date,
  ): Promise<AgentAnalysisResult | null> {
    const result = this.results.find((item) => item.id === id && item.deletedAt === null);
    if (!result) return null;
    Object.assign(result, structuredClone(patch), { updatedAt });
    return structuredClone(result);
  }

  async softDelete(id: string, deletedAt: Date): Promise<boolean> {
    const result = this.results.find((item) => item.id === id && item.deletedAt === null);
    if (!result) return false;
    result.deletedAt = deletedAt;
    result.updatedAt = deletedAt;
    return true;
  }
}

function beforeCursor(
  result: AgentAnalysisResult,
  cursor: { createdAt: Date; id: string },
): boolean {
  return (
    result.createdAt < cursor.createdAt ||
    (result.createdAt.getTime() === cursor.createdAt.getTime() && result.id < cursor.id)
  );
}

function clone(result: AgentAnalysisResult | undefined): AgentAnalysisResult | null {
  return result ? structuredClone(result) : null;
}
