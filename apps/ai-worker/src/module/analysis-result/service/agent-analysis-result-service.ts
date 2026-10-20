import { type ActorContext, ActorType } from "@wayline/common/identity";
import { paginateByCursor } from "@wayline/common/pagination";
import type { AgentPromptRepository } from "../../agent-prompt/domain/repository";
import type {
  CreateAgentAnalysisResultRequest,
  ListAgentAnalysisResultsRequest,
  UpdateAgentAnalysisResultRequest,
} from "../app/dto";
import type { AgentAnalysisResult, AgentAnalysisResultPatch } from "../domain/analysis-result";
import { agentAnalysisResultErrors } from "../domain/error";
import type { AgentAnalysisResultRepository } from "../domain/repository";

export class AgentAnalysisResultService {
  constructor(
    private readonly results: AgentAnalysisResultRepository,
    private readonly prompts: AgentPromptRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(
    actor: ActorContext | null,
    request: CreateAgentAnalysisResultRequest,
  ): Promise<AgentAnalysisResult> {
    requireAdmin(actor);
    if (!(await this.prompts.findActiveById(request.prompt_id))) {
      throw agentAnalysisResultErrors.promptNotFound;
    }
    const now = this.now();
    const common = {
      id: crypto.randomUUID(),
      organizationId: request.organization_id,
      deliveryRequestId: request.delivery_request_id,
      deliveryRequestRevisionNumber: request.delivery_request_revision_number,
      baseGraphRevision: request.base_graph_revision,
      promptId: request.prompt_id,
      inputText: request.input_text,
      outputText: request.output_text,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    const result: AgentAnalysisResult =
      request.result_type === "graph_document"
        ? {
            ...common,
            resultType: request.result_type,
            graphDocumentPayload: request.graph_document_payload,
            graphMutationPayload: null,
          }
        : {
            ...common,
            resultType: request.result_type,
            graphDocumentPayload: null,
            graphMutationPayload: request.graph_mutation_payload,
          };
    await this.results.create(result);
    return result;
  }

  async list(
    actor: ActorContext | null,
    request: ListAgentAnalysisResultsRequest,
  ): Promise<{ items: AgentAnalysisResult[]; nextCursor: string | null }> {
    requireAdmin(actor);
    return await paginateByCursor({
      request,
      invalidInput: agentAnalysisResultErrors.invalidInput,
      load: (query) =>
        this.results.list({
          ...query,
          ...(request.organization_id ? { organizationId: request.organization_id } : {}),
          ...(request.delivery_request_id
            ? { deliveryRequestId: request.delivery_request_id }
            : {}),
        }),
      cursorOf: ({ createdAt, id }) => ({ createdAt, id }),
    });
  }

  async get(actor: ActorContext | null, id: string): Promise<AgentAnalysisResult> {
    requireAdmin(actor);
    const result = await this.results.findById(id);
    if (!result) throw agentAnalysisResultErrors.notFound;
    return result;
  }

  async update(
    actor: ActorContext | null,
    id: string,
    request: UpdateAgentAnalysisResultRequest,
  ): Promise<AgentAnalysisResult> {
    const current = await this.get(actor, id);
    const patch = resultPatch(current, request);
    const updated = await this.results.update(id, patch, this.now());
    if (!updated) throw agentAnalysisResultErrors.notFound;
    return updated;
  }

  async delete(actor: ActorContext | null, id: string): Promise<{ id: string }> {
    requireAdmin(actor);
    if (!(await this.results.softDelete(id, this.now()))) {
      throw agentAnalysisResultErrors.notFound;
    }
    return { id };
  }
}

function resultPatch(
  current: AgentAnalysisResult,
  request: UpdateAgentAnalysisResultRequest,
): AgentAnalysisResultPatch {
  const outputText = request.output_text ?? current.outputText;
  if (request.graph_document_payload !== undefined) {
    return {
      outputText,
      resultType: "graph_document",
      graphDocumentPayload: request.graph_document_payload,
      graphMutationPayload: null,
    };
  }
  if (request.graph_mutation_payload !== undefined) {
    return {
      outputText,
      resultType: "graph_mutation",
      graphDocumentPayload: null,
      graphMutationPayload: request.graph_mutation_payload,
    };
  }
  return current.resultType === "graph_document"
    ? {
        outputText,
        resultType: current.resultType,
        graphDocumentPayload: current.graphDocumentPayload,
        graphMutationPayload: null,
      }
    : {
        outputText,
        resultType: current.resultType,
        graphDocumentPayload: null,
        graphMutationPayload: current.graphMutationPayload,
      };
}

function requireAdmin(actor: ActorContext | null): ActorContext {
  if (!actor) throw agentAnalysisResultErrors.authenticationRequired;
  if (actor.type !== ActorType.AdminUser) throw agentAnalysisResultErrors.adminRequired;
  return actor;
}
