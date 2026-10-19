import { OpenAPIHono } from "@hono/zod-openapi";
import { createHealthRouter } from "@wayline/platform/health";
import { accessLog, requestId } from "@wayline/platform/http/middleware";

export function createAiApp(): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.route("/", createHealthRouter());
  return app;
}
