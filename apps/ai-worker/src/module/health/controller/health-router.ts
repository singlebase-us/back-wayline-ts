import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { HealthService } from "../service/health-service";

const healthResponseSchema = z
  .object({
    code: z.literal(0),
    message: z.literal("ok"),
    data: z.object({ status: z.literal("ok") }),
  })
  .openapi("HealthSuccess");

const healthzRoute = createHealthRoute("/healthz", "服务存活检查");
const readyzRoute = createHealthRoute("/readyz", "服务就绪检查");
const apiHealthRoute = createHealthRoute("/api/v1/health", "服务状态检查");

export function createHealthRouter(service: HealthService): OpenAPIHono {
  const router = new OpenAPIHono();
  router.openapi(healthzRoute, (c) =>
    c.json({ code: 0 as const, message: "ok" as const, data: service.status() }, 200),
  );
  router.openapi(readyzRoute, (c) =>
    c.json({ code: 0 as const, message: "ok" as const, data: service.status() }, 200),
  );
  router.openapi(apiHealthRoute, (c) =>
    c.json({ code: 0 as const, message: "ok" as const, data: service.status() }, 200),
  );
  return router;
}

function createHealthRoute(path: "/healthz" | "/readyz" | "/api/v1/health", summary: string) {
  return createRoute({
    method: "get",
    path,
    summary,
    tags: ["健康检查"],
    responses: {
      200: {
        description: "服务正常",
        content: { "application/json": { schema: healthResponseSchema } },
      },
    },
  });
}
