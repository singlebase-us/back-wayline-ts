import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { GatewayEnvironment } from "../../../platform/http/context";
import type { HealthService } from "../service/health-service";

const healthResponseSchema = z
  .object({
    code: z.literal(0),
    message: z.literal("ok"),
    data: z.object({
      status: z.literal("ok"),
      service: z.literal("back-wayline-gateway"),
      version: z.string(),
    }),
  })
  .openapi("HealthSuccess");

const requestHeadersSchema = z.object({
  "X-Request-ID": z
    .string()
    .optional()
    .openapi({
      param: { name: "X-Request-ID", in: "header" },
      description: "调用方提供的请求 ID",
    }),
});

const healthzRoute = createHealthRoute("/healthz", "服务存活检查");
const readyzRoute = createHealthRoute("/readyz", "服务就绪检查");
const apiHealthRoute = createHealthRoute("/api/v1/health", "网关版本与状态");

export function createHealthRouter(service: HealthService): OpenAPIHono<GatewayEnvironment> {
  const router = new OpenAPIHono<GatewayEnvironment>();
  router.openapi(healthzRoute, (c) =>
    c.json(
      { code: 0 as const, message: "ok" as const, data: service.status(c.env.GATEWAY_VERSION) },
      200,
    ),
  );
  router.openapi(readyzRoute, (c) =>
    c.json(
      { code: 0 as const, message: "ok" as const, data: service.status(c.env.GATEWAY_VERSION) },
      200,
    ),
  );
  router.openapi(apiHealthRoute, (c) =>
    c.json(
      { code: 0 as const, message: "ok" as const, data: service.status(c.env.GATEWAY_VERSION) },
      200,
    ),
  );
  return router;
}

function createHealthRoute(path: "/healthz" | "/readyz" | "/api/v1/health", summary: string) {
  return createRoute({
    method: "get",
    path,
    summary,
    tags: ["健康检查"],
    request: { headers: requestHeadersSchema },
    responses: {
      200: {
        description: "服务正常",
        content: { "application/json": { schema: healthResponseSchema } },
      },
    },
  });
}
