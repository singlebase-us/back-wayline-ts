import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import type { GatewayEnvironment } from "./context";

const allowedMethods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

export function gatewayCors(): MiddlewareHandler<GatewayEnvironment> {
  return cors({
    origin: "*",
    allowMethods: allowedMethods,
    exposeHeaders: ["X-Request-ID"],
    maxAge: 86_400,
  });
}
