import { describe, expect, it } from "vitest";
import { createHealthRouter, type ReadinessProbe } from "./module";

describe("health module", () => {
  it("serves the fixed health routes without a readiness probe", async () => {
    const router = createHealthRouter();

    for (const path of ["/healthz", "/readyz", "/api/v1/health"]) {
      const response = await router.request(`http://health${path}`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        code: 0,
        message: "ok",
        data: { status: "ok" },
      });
    }
  });

  it("checks readiness exactly once and never checks liveness", async () => {
    let checks = 0;
    const readiness: ReadinessProbe = {
      async check() {
        checks += 1;
      },
    };
    const router = createHealthRouter({ readiness });

    await router.request("http://health/healthz");
    await router.request("http://health/api/v1/health");
    expect(checks).toBe(0);

    const ready = await router.request("http://health/readyz");
    expect(ready.status).toBe(200);
    expect(checks).toBe(1);
  });

  it("owns the readiness failure response", async () => {
    const router = createHealthRouter({
      readiness: {
        async check() {
          throw new Error("database unavailable");
        },
      },
    });

    const response = await router.request("http://health/readyz");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: 500000, message: "service unavailable" });
  });

  it("adds configured service identity and version", async () => {
    interface TestEnvironment {
      Bindings: { VERSION?: string };
    }
    const router = createHealthRouter<TestEnvironment>({
      service: {
        name: "back-wayline-test",
        version: (bindings) => bindings.VERSION ?? "dev",
      },
      documentRequestId: true,
    });

    const response = await router.request("http://health/api/v1/health", {}, { VERSION: "test" });
    expect(await response.json()).toEqual({
      code: 0,
      message: "ok",
      data: { status: "ok", service: "back-wayline-test", version: "test" },
    });

    const document = router.getOpenAPI31Document({
      openapi: "3.1.0",
      info: { title: "Health", version: "1.0.0" },
    });
    expect(document.paths?.["/api/v1/health"]?.get?.parameters).toContainEqual(
      expect.objectContaining({ name: "X-Request-ID", in: "header" }),
    );
  });
});
