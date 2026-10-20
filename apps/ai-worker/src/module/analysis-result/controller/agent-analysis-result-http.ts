import type { AgentAnalysisResult } from "../domain/analysis-result";

export function presentAgentAnalysisResult(result: AgentAnalysisResult) {
  const common = {
    id: result.id,
    organization_id: result.organizationId,
    delivery_request_id: result.deliveryRequestId,
    delivery_request_revision_number: result.deliveryRequestRevisionNumber,
    base_graph_revision: result.baseGraphRevision,
    prompt_id: result.promptId,
    input_text: result.inputText,
    output_text: result.outputText,
    created_at: result.createdAt.toISOString(),
    updated_at: result.updatedAt.toISOString(),
  };
  return result.resultType === "graph_document"
    ? {
        ...common,
        result_type: result.resultType,
        graph_document_payload: result.graphDocumentPayload,
        graph_mutation_payload: null,
      }
    : {
        ...common,
        result_type: result.resultType,
        graph_document_payload: null,
        graph_mutation_payload: result.graphMutationPayload,
      };
}
