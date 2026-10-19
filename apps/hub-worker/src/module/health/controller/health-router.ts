import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { healthResponseSchema as healthDataSchema } from "../app/health-dto";
import type { HealthService } from "../service/health-service";

const healthResponseSchema = z
  .object({
    code: z.literal(0),
    message: z.literal("ok"),
    data: healthDataSchema,
  })
  .openapi("HealthSuccess");

const errorResponseSchema = z
  .object({ code: z.number().int(), message: z.string() })
  .openapi("ErrorResponse");

export function createHealthRouter(service: HealthService): OpenAPIHono {
  const router = new OpenAPIHono();
  router.openapi(createHealthRoute("/healthz", "服务存活检查"), (c) =>
    c.json({ code: 0 as const, message: "ok" as const, data: service.live() }, 200),
  );
  router.openapi(createHealthRoute("/api/v1/health", "服务状态检查"), (c) =>
    c.json({ code: 0 as const, message: "ok" as const, data: service.live() }, 200),
  );
  router.openapi(
    createRoute({
      method: "get",
      path: "/readyz",
      summary: "服务就绪检查",
      tags: ["健康检查"],
      responses: {
        200: {
          description: "服务就绪",
          content: { "application/json": { schema: healthResponseSchema } },
        },
        503: {
          description: "数据库不可用",
          content: { "application/json": { schema: errorResponseSchema } },
        },
      },
    }),
    async (c) =>
      c.json({ code: 0 as const, message: "ok" as const, data: await service.ready() }, 200),
  );
  return router;
}

function createHealthRoute(path: "/healthz" | "/api/v1/health", summary: string) {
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
