import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { Env } from "hono";
import {
  createErrorResponseSchema,
  jsonResponse,
  successBody,
  successSchema,
} from "../http/contract";

export interface ReadinessProbe {
  check(): Promise<void>;
}

export interface HealthRouterOptions<E extends Env = Env> {
  readiness?: ReadinessProbe;
  service?: {
    name: string;
    version(bindings: E["Bindings"]): string;
  };
  documentRequestId?: boolean;
}

const statusSchema = z.object({ status: z.literal("ok") });
const requestHeadersSchema = z.object({
  "X-Request-ID": z
    .string()
    .optional()
    .openapi({
      param: { name: "X-Request-ID", in: "header" },
      description: "调用方提供的请求 ID",
    }),
});

export function createHealthRouter<E extends Env = Env>(
  options: HealthRouterOptions<E> = {},
): OpenAPIHono<E> {
  const router = new OpenAPIHono<E>();
  const dataSchema = options.service
    ? statusSchema.extend({ service: z.literal(options.service.name), version: z.string() })
    : statusSchema;
  const responseSchema = successSchema("HealthSuccess", dataSchema);
  const errorResponseSchema = createErrorResponseSchema("ErrorResponse");
  const request = options.documentRequestId ? { headers: requestHeadersSchema } : undefined;

  router.openapi(
    createRoute({
      method: "get",
      path: "/healthz",
      summary: "服务存活检查",
      tags: ["健康检查"],
      ...(request ? { request } : {}),
      responses: { 200: jsonResponse("服务正常", responseSchema) },
    }),
    (c) => c.json(successBody(status(options, c.env)) as never, 200),
  );
  if (options.readiness) {
    const readiness = options.readiness;
    router.openapi(
      createRoute({
        method: "get",
        path: "/readyz",
        summary: "服务就绪检查",
        tags: ["健康检查"],
        ...(request ? { request } : {}),
        responses: {
          200: jsonResponse("服务就绪", responseSchema),
          503: jsonResponse("数据库不可用", errorResponseSchema),
        },
      }),
      async (c) => {
        try {
          await readiness.check();
        } catch {
          return c.json({ code: 500000, message: "service unavailable" } as never, 503);
        }
        return c.json(successBody(status(options, c.env)) as never, 200);
      },
    );
  } else {
    router.openapi(
      createRoute({
        method: "get",
        path: "/readyz",
        summary: "服务就绪检查",
        tags: ["健康检查"],
        ...(request ? { request } : {}),
        responses: { 200: jsonResponse("服务正常", responseSchema) },
      }),
      (c) => c.json(successBody(status(options, c.env)) as never, 200),
    );
  }
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/health",
      summary: options.service ? "网关版本与状态" : "服务状态检查",
      tags: ["健康检查"],
      ...(request ? { request } : {}),
      responses: { 200: jsonResponse("服务正常", responseSchema) },
    }),
    (c) => c.json(successBody(status(options, c.env)) as never, 200),
  );
  return router;
}

function status<E extends Env>(options: HealthRouterOptions<E>, bindings: E["Bindings"]) {
  if (!options.service) return { status: "ok" as const };
  return {
    status: "ok" as const,
    service: options.service.name,
    version: options.service.version(bindings),
  };
}
