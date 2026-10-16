import { internalHeaders } from "@wayline/contracts";
import type { MiddlewareHandler } from "hono";

export const requestId: MiddlewareHandler = async (c, next) => {
  const supplied = c.req.header(internalHeaders.requestId)?.trim();
  const id = supplied && supplied.length <= 128 ? supplied : crypto.randomUUID();
  c.set("requestId", id);
  await next();
  c.header(internalHeaders.requestId, id);
};

export const accessLog: MiddlewareHandler = async (c, next) => {
  const startedAt = Date.now();
  await next();
  console.log(
    JSON.stringify({
      level: "info",
      message: "http request",
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      status: c.res.status,
      latency_ms: Date.now() - startedAt,
      request_id: c.get("requestId") as string | undefined,
    }),
  );
};

declare module "hono" {
  interface ContextVariableMap {
    requestId: string;
  }
}
