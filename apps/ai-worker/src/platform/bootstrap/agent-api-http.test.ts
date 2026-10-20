import { describe, expect, it } from "vitest";
import { InMemoryAgentPromptRepository } from "../../module/agent-prompt/infra/in-memory-agent-prompt-repository";
import { InMemoryAgentAnalysisResultRepository } from "../../module/analysis-result/infra/in-memory-agent-analysis-result-repository";
import { createAiApp } from "./app";

const adminId = "10000000-0000-4000-8000-000000000001";
const organizationId = "20000000-0000-4000-8000-000000000001";
const deliveryRequestId = "30000000-0000-4000-8000-000000000001";
const adminHeaders = { "X-Admin-ID": adminId };

describe("AI admin API", () => {
  it("manages immutable Prompt versions, rollback and soft deletion", async () => {
    const app = testApp();
    const anonymous = await app.request("http://ai/api/v1/admin/agent-prompts");
    expect(anonymous.status).toBe(401);

    const created = await app.request(
      "http://ai/api/v1/admin/agent-prompts",
      jsonRequest("POST", { key: "delivery.analysis", prompt: "Prompt v1" }),
    );
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ data: { version: 1, prompt: "Prompt v1" } });

    const conflict = await app.request(
      "http://ai/api/v1/admin/agent-prompts",
      jsonRequest("POST", { key: "delivery.analysis", prompt: "Duplicate" }),
    );
    expect(conflict.status).toBe(409);

    const updated = await app.request(
      "http://ai/api/v1/admin/agent-prompts/delivery.analysis",
      jsonRequest("PATCH", { prompt: "Prompt v2" }),
    );
    expect(await updated.json()).toMatchObject({ data: { version: 2, prompt: "Prompt v2" } });

    const rolledBack = await app.request(
      "http://ai/api/v1/admin/agent-prompts/delivery.analysis/rollback",
      jsonRequest("POST", { version: 1 }),
    );
    expect(rolledBack.status).toBe(201);
    expect(await rolledBack.json()).toMatchObject({ data: { version: 3, prompt: "Prompt v1" } });

    const versions = await app.request(
      "http://ai/api/v1/admin/agent-prompts/delivery.analysis/versions",
      { headers: adminHeaders },
    );
    const versionsBody = await versions.json<{ data: Array<{ version: number }> }>();
    expect(versionsBody.data.map(({ version }) => version)).toEqual([3, 2, 1]);

    const deleted = await app.request("http://ai/api/v1/admin/agent-prompts/delivery.analysis", {
      method: "DELETE",
      headers: adminHeaders,
    });
    expect(deleted.status).toBe(200);
    const missing = await app.request("http://ai/api/v1/admin/agent-prompts/delivery.analysis", {
      headers: adminHeaders,
    });
    expect(missing.status).toBe(404);
  });

  it("creates, filters, updates and soft-deletes analysis results", async () => {
    const app = testApp();
    const promptResponse = await app.request(
      "http://ai/api/v1/admin/agent-prompts",
      jsonRequest("POST", { key: "delivery.analysis", prompt: "Analyze input" }),
    );
    const promptId = (await promptResponse.json<{ data: { id: string } }>()).data.id;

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
    const resultId = (await created.json<{ data: { id: string } }>()).data.id;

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
      data: {
        result_type: "graph_mutation",
        graph_document_payload: null,
        graph_mutation_payload: { operations: [] },
        output_text: "Mutation ready",
      },
    });

    const deleted = await app.request(`http://ai/api/v1/admin/agent-analysis-results/${resultId}`, {
      method: "DELETE",
      headers: adminHeaders,
    });
    expect(deleted.status).toBe(200);
    const missing = await app.request(`http://ai/api/v1/admin/agent-analysis-results/${resultId}`, {
      headers: adminHeaders,
    });
    expect(missing.status).toBe(404);
  });
});

function testApp() {
  return createAiApp({
    readiness: { check: async () => undefined },
    prompts: new InMemoryAgentPromptRepository(),
    analysisResults: new InMemoryAgentAnalysisResultRepository(),
  });
}

function jsonRequest(method: "POST" | "PATCH", body: unknown): RequestInit {
  return {
    method,
    headers: { ...adminHeaders, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}
