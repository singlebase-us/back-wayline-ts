import { describe, expect, it } from "vitest";
import { createAiApp } from "./app";

describe("ai worker", () => {
  it("is an independently runnable service boundary", async () => {
    const app = createAiApp();
    for (const path of ["/healthz", "/readyz", "/api/v1/health"]) {
      const response = await app.request(`http://ai${path}`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ code: 0, message: "ok", data: { status: "ok" } });
    }
  });
});
