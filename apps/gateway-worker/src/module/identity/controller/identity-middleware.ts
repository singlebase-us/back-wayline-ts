import { logger, type Logger } from "@wayline/platform/observability/logger";
import type { MiddlewareHandler } from "hono";
import type { GatewayEnvironment } from "../../../platform/http/context";
import type { IdentityService } from "../service/identity-service";

export function identityMiddleware(
  service: IdentityService,
  log: Logger = logger,
): MiddlewareHandler<GatewayEnvironment> {
  return async (c, next) => {
    const authorization = c.req.header("Authorization")?.trim();
    const result = await service.identify(authorization);
    c.set("principal", result.principal);
    if (result.error !== undefined) {
      log.log("warn", "request token was not accepted; forwarding anonymously", {
        request_id: c.get("requestId"),
        error: errorMessage(result.error),
      });
    }

    await next();
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (typeof error === "number" || typeof error === "boolean" || typeof error === "bigint") {
    return error.toString();
  }
  return "unknown authentication error";
}
