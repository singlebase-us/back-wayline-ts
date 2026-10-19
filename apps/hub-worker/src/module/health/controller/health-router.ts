import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  createErrorResponseSchema,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { healthResponseSchema as healthDataSchema } from "../app/health-dto";
import type { HealthService } from "../service/health-service";

const healthResponseSchema = successSchema("HealthSuccess", healthDataSchema);
const errorResponseSchema = createErrorResponseSchema("ErrorResponse");

export function createHealthRouter(service: HealthService): OpenAPIHono {
  const router = new OpenAPIHono();
  router.openapi(createHealthRoute("/healthz", "服务存活检查"), (c) =>
    c.json(successBody(service.live()), 200),
  );
  router.openapi(createHealthRoute("/api/v1/health", "服务状态检查"), (c) =>
    c.json(successBody(service.live()), 200),
  );
  router.openapi(
    createRoute({
      method: "get",
      path: "/readyz",
      summary: "服务就绪检查",
      tags: ["健康检查"],
      responses: {
        200: jsonResponse("服务就绪", healthResponseSchema),
        503: jsonResponse("数据库不可用", errorResponseSchema),
      },
    }),
    async (c) => c.json(successBody(await service.ready()), 200),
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
      200: jsonResponse("服务正常", healthResponseSchema),
    },
  });
}
