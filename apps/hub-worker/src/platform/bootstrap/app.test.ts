import { describe, expect, it } from "vitest";
import { createHubApp } from "./app";

describe("hub worker", () => {
  it("provides live and ready health checks", async () => {
    let pings = 0;
    const app = createHubApp({ ping: async () => void (pings += 1) });
    const live = await app.request("http://hub/healthz");
    const ready = await app.request("http://hub/readyz");
    expect(live.status).toBe(200);
    expect(ready.status).toBe(200);
    expect(pings).toBe(1);
  });

  it("reports readiness failure without making liveness fail", async () => {
    const app = createHubApp({ ping: () => Promise.reject(new Error("database unavailable")) });
    const live = await app.request("http://hub/healthz");
    const ready = await app.request("http://hub/readyz");
    expect(live.status).toBe(200);
    expect(ready.status).toBe(503);
  });
});
