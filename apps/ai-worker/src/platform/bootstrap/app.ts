import { OpenAPIHono } from "@hono/zod-openapi";
import { createHealthRouter, type ReadinessProbe } from "@wayline/platform/health";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { PostgresReadinessProbe } from "../../module/health/infra/postgres-readiness-probe";
import { PostgresClient } from "../database/postgres-client";

export interface AiBindings {
  AI_DATABASE: Hyperdrive;
}

export interface AiAppDependencies {
  readiness: ReadinessProbe;
}

export function createAiApp(dependencies: AiAppDependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.route("/", createHealthRouter({ readiness: dependencies.readiness }));
  return app;
}

let cached: { connectionString: string; app: OpenAPIHono } | undefined;

export async function fetchAiWorker(
  request: Request,
  env: AiBindings,
  executionContext: ExecutionContext,
): Promise<Response> {
  if (!cached || cached.connectionString !== env.AI_DATABASE.connectionString) {
    const database = new PostgresClient(env.AI_DATABASE.connectionString);
    cached = {
      connectionString: env.AI_DATABASE.connectionString,
      app: createAiApp({ readiness: new PostgresReadinessProbe(database) }),
    };
  }
  return await cached.app.fetch(request, env, executionContext);
}
