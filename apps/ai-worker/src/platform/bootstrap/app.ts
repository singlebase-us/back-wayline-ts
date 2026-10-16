import { OpenAPIHono } from "@hono/zod-openapi";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { createHealthRouter } from "../../module/health/controller/health-router";
import { HealthService } from "../../module/health/service/health-service";

export function createAiApp(): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.route("/", createHealthRouter(new HealthService()));
  return app;
}
