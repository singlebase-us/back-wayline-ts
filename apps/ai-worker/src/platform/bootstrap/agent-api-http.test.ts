/* eslint-disable @typescript-eslint/unbound-method -- service methods are Vitest mocks */
import { mockPort } from "@wayline/testing";
import { describe, expect, it, vi } from "vitest";
import type { AgentPrompt } from "../../module/agent-prompt/domain/agent-prompt";
import { agentPromptErrors } from "../../module/agent-prompt/domain/error";
import type { AgentPromptService } from "../../module/agent-prompt/service/agent-prompt-service";
import { createAiApp } from "./app";

const adminId = "10000000-0000-4000-8000-000000000001";
const promptId = "40000000-0000-4000-8000-000000000001";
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

  it("removes the legacy analysis result API", async () => {
    expect(
      (
        await fixture().app.request("http://ai/api/v1/admin/agent-analysis-results", {
          headers: adminHeaders,
        })
      ).status,
    ).toBe(404);
  });
});

function fixture() {
  const prompts = mockPort<AgentPromptService>();
  return {
    prompts,
    app: createAiApp({
      readiness: { check: async () => undefined },
      promptService: prompts,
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

function jsonRequest(method: "POST" | "PATCH", body: unknown): RequestInit {
  return {
    method,
    headers: { ...adminHeaders, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}
