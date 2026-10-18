import { OpenAPIHono } from "@hono/zod-openapi";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { errorResponse } from "@wayline/platform/http/response";
import { createHealthRouter } from "../../module/health/controller/health-router";
import type { DatabasePinger } from "../../module/health/domain/health";
import { PostgresDatabasePinger } from "../../module/health/infra/postgres-database-pinger";
import { HealthService } from "../../module/health/service/health-service";
import { PostgresClient } from "../database/postgres-client";

export interface HubBindings {
  HUB_DATABASE: Hyperdrive;
}

export function createHubApp(database: DatabasePinger): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.onError((error, c) => errorResponse(c, error));
  app.route("/", createHealthRouter(new HealthService(database)));
  return app;
}

let cached: { connectionString: string; app: OpenAPIHono } | undefined;

export async function fetchHubWorker(
  request: Request,
  env: HubBindings,
  executionContext: ExecutionContext,
): Promise<Response> {
  if (!cached || cached.connectionString !== env.HUB_DATABASE.connectionString) {
    const database = new PostgresClient(env.HUB_DATABASE.connectionString);
    cached = {
      connectionString: env.HUB_DATABASE.connectionString,
      app: createHubApp(new PostgresDatabasePinger(database)),
    };
  }
  return await cached.app.fetch(request, env, executionContext);
}
