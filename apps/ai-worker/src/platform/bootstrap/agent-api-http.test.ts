/* eslint-disable @typescript-eslint/unbound-method -- service methods are Vitest mocks */
import { mockPort } from "@wayline/testing";
import { describe, expect, it, vi } from "vitest";
import type { AgentPrompt } from "../../module/agent-prompt/domain/agent-prompt";
import { agentPromptErrors } from "../../module/agent-prompt/domain/error";
import type { AgentPromptService } from "../../module/agent-prompt/service/agent-prompt-service";
import type { AgentAnalysisResult } from "../../module/analysis-result/domain/analysis-result";
import type { AgentAnalysisResultService } from "../../module/analysis-result/service/agent-analysis-result-service";
import { createAiApp } from "./app";

const adminId = "10000000-0000-4000-8000-000000000001";
const promptId = "40000000-0000-4000-8000-000000000001";
const resultId = "50000000-0000-4000-8000-000000000001";
const organizationId = "20000000-0000-4000-8000-000000000001";
const deliveryRequestId = "30000000-0000-4000-8000-000000000001";
const adminHeaders = { "X-Admin-ID": adminId };
const createdAt = new Date("2026-10-20T08:00:00.000Z");

describe("AI admin API", () => {
  it("validates identity and maps Prompt requests and responses", async () => {
    const { app, prompts } = fixture();
    const first = prompt(1, "Prompt v1");
    const second = prompt(2, "Prompt v2");
    vi.mocked(prompts.create).mockResolvedValue(first);
    vi.mocked(prompts.update).mockResolvedValue(second);
    vi.mocked(prompts.listVersions).mockResolvedValue([second, first]);
    vi.mocked(prompts.delete).mockResolvedValue({ key: first.promptKey });
    vi.mocked(prompts.list).mockRejectedValue(agentPromptErrors.authenticationRequired);

    expect((await app.request("http://ai/api/v1/admin/agent-prompts")).status).toBe(401);

    const created = await app.request(
      "http://ai/api/v1/admin/agent-prompts",
      jsonRequest("POST", { key: first.promptKey, prompt: first.promptContent }),
    );
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ data: { version: 1, prompt: "Prompt v1" } });
    expect(prompts.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: "admin", id: adminId }),
      { key: first.promptKey, prompt: first.promptContent },
    );

    const updated = await app.request(
      `http://ai/api/v1/admin/agent-prompts/${first.promptKey}`,
      jsonRequest("PATCH", { prompt: second.promptContent }),
    );
    expect(await updated.json()).toMatchObject({ data: { version: 2, prompt: "Prompt v2" } });

    const versions = await app.request(
      `http://ai/api/v1/admin/agent-prompts/${first.promptKey}/versions`,
      { headers: adminHeaders },
    );
    const versionsBody = await versions.json<{ data: Array<{ version: number }> }>();
    expect(versionsBody.data.map(({ version }) => version)).toEqual([2, 1]);

    const deleted = await app.request(`http://ai/api/v1/admin/agent-prompts/${first.promptKey}`, {
      method: "DELETE",
      headers: adminHeaders,
    });
    expect(deleted.status).toBe(200);
  });

  it("maps analysis result create, list, update and delete routes", async () => {
    const { app, results } = fixture();
    const document = analysisResult("graph_document");
    const mutation = analysisResult("graph_mutation");
    vi.mocked(results.create).mockResolvedValue(document);
    vi.mocked(results.list).mockResolvedValue({ items: [document], nextCursor: null });
    vi.mocked(results.update).mockResolvedValue(mutation);
    vi.mocked(results.delete).mockResolvedValue({ id: resultId });

    const created = await app.request(
      "http://ai/api/v1/admin/agent-analysis-results",
      jsonRequest("POST", {
        organization_id: organizationId,
        delivery_request_id: deliveryRequestId,
        delivery_request_revision_number: 1,
        base_graph_revision: 0,
        prompt_id: promptId,
        result_type: "graph_document",
        input_text: "Build authentication",
        graph_document_payload: { nodes: [], edges: [] },
        output_text: "Draft graph ready",
      }),
    );
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ data: { id: resultId } });

    const listed = await app.request(
      `http://ai/api/v1/admin/agent-analysis-results?delivery_request_id=${deliveryRequestId}`,
      { headers: adminHeaders },
    );
    expect(await listed.json()).toMatchObject({ data: { items: [{ id: resultId }] } });

    const updated = await app.request(
      `http://ai/api/v1/admin/agent-analysis-results/${resultId}`,
      jsonRequest("PATCH", {
        graph_mutation_payload: { operations: [] },
        output_text: "Mutation ready",
      }),
    );
    expect(await updated.json()).toMatchObject({
      data: { result_type: "graph_mutation", graph_mutation_payload: { operations: [] } },
    });

    const deleted = await app.request(`http://ai/api/v1/admin/agent-analysis-results/${resultId}`, {
      method: "DELETE",
      headers: adminHeaders,
    });
    expect(deleted.status).toBe(200);
  });
});

function fixture() {
  const prompts = mockPort<AgentPromptService>();
  const results = mockPort<AgentAnalysisResultService>();
  return {
    prompts,
    results,
    app: createAiApp({
      readiness: { check: async () => undefined },
      promptService: prompts,
      analysisResultService: results,
    }),
  };
}

function prompt(version: number, content: string): AgentPrompt {
  return {
    id: promptId,
    promptKey: "delivery.analysis",
    promptContent: content,
    version,
    createdByAdminId: adminId,
    createdAt,
    deletedAt: null,
  };
}

function analysisResult(type: "graph_document" | "graph_mutation"): AgentAnalysisResult {
  const common = {
    id: resultId,
    organizationId,
    deliveryRequestId,
    deliveryRequestRevisionNumber: 1,
    baseGraphRevision: 0,
    promptId,
    inputText: "Build authentication",
    outputText: type === "graph_document" ? "Draft graph ready" : "Mutation ready",
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
  };
  return type === "graph_document"
    ? {
        ...common,
        resultType: type,
        graphDocumentPayload: { nodes: [], edges: [] },
        graphMutationPayload: null,
      }
    : {
        ...common,
        resultType: type,
        graphDocumentPayload: null,
        graphMutationPayload: { operations: [] },
      };
}

function jsonRequest(method: "POST" | "PATCH", body: unknown): RequestInit {
  return {
    method,
    headers: { ...adminHeaders, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}
