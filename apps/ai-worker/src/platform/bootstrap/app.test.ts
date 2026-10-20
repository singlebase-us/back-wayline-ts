import { describe, expect, it } from "vitest";
import { InMemoryAgentPromptRepository } from "../../module/agent-prompt/infra/in-memory-agent-prompt-repository";
import { InMemoryAgentAnalysisResultRepository } from "../../module/analysis-result/infra/in-memory-agent-analysis-result-repository";
import { createAiApp } from "./app";

describe("ai worker", () => {
  it("provides live and database-backed ready health checks", async () => {
    let pings = 0;
    const app = testApp({ check: async () => void (pings += 1) });
    const live = await app.request("http://ai/healthz");
    const ready = await app.request("http://ai/readyz");
    const api = await app.request("http://ai/api/v1/health");

    expect(live.status).toBe(200);
    expect(ready.status).toBe(200);
    expect(api.status).toBe(200);
    expect(pings).toBe(1);
  });

  it("keeps liveness available when PostgreSQL readiness fails", async () => {
    const app = testApp({
      check: async () => await Promise.reject(new Error("database unavailable")),
    });
    const live = await app.request("http://ai/healthz");
    const ready = await app.request("http://ai/readyz");

    expect(live.status).toBe(200);
    expect(ready.status).toBe(503);
  });
});

function testApp(readiness: { check(): Promise<void> }) {
  return createAiApp({
    readiness,
    prompts: new InMemoryAgentPromptRepository(),
    analysisResults: new InMemoryAgentAnalysisResultRepository(),
  });
}
