import { internalHeaders } from "@wayline/contracts";
import type { MiddlewareHandler } from "hono";
import { logger, type Logger } from "../observability/logger";

export function createRequestIdMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    const supplied = c.req.header(internalHeaders.requestId)?.trim();
    const id = supplied && supplied.length <= 128 ? supplied : crypto.randomUUID();
    c.set("requestId", id);
    c.header(internalHeaders.requestId, id);
    await next();
  };
}

export function createAccessLogMiddleware(log: Logger = logger): MiddlewareHandler {
  return async (c, next) => {
    const startedAt = Date.now();
    try {
      await next();
    } finally {
      log.log("info", "http request", {
        method: c.req.method,
        path: new URL(c.req.url).pathname,
        status: c.finalized ? c.res.status : 500,
        latency_ms: Date.now() - startedAt,
        request_id: c.get("requestId"),
      });
    }
  };
}

export const requestId: MiddlewareHandler = createRequestIdMiddleware();
export const accessLog: MiddlewareHandler = createAccessLogMiddleware();

declare module "hono" {
  interface ContextVariableMap {
    requestId: string;
  }
}
