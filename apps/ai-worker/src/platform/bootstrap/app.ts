import { OpenAPIHono } from "@hono/zod-openapi";
import { createHealthRouter, type ReadinessProbe } from "@wayline/platform/health";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { errorResponse } from "@wayline/platform/http/response";
import { createAdminAgentPromptRouter } from "../../module/agent-prompt/controller/admin-agent-prompt-router";
import type { AgentPromptRepository } from "../../module/agent-prompt/domain/repository";
import { PostgresAgentPromptRepository } from "../../module/agent-prompt/infra/postgres-agent-prompt-repository";
import { AgentPromptService } from "../../module/agent-prompt/service/agent-prompt-service";
import { PostgresReadinessProbe } from "../../module/health/infra/postgres-readiness-probe";
import { PostgresClient } from "../database/postgres-client";

export interface AiBindings {
  AI_DATABASE: Hyperdrive;
}

interface AiRepositoryDependencies {
  readiness: ReadinessProbe;
  prompts: AgentPromptRepository;
}

interface AiServiceDependencies {
  readiness: ReadinessProbe;
  promptService: AgentPromptService;
}

export type AiAppDependencies = AiRepositoryDependencies | AiServiceDependencies;

export function createAiApp(dependencies: AiAppDependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.onError((error, c) => errorResponse(c, error));
  const { promptService } =
    "promptService" in dependencies
      ? dependencies
      : {
          promptService: new AgentPromptService(dependencies.prompts),
        };
  app.route("/", createHealthRouter({ readiness: dependencies.readiness }));
  app.route("/", createAdminAgentPromptRouter(promptService));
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
      app: createAiApp({
        readiness: new PostgresReadinessProbe(database),
        prompts: new PostgresAgentPromptRepository(database),
      }),
    };
  }
  return await cached.app.fetch(request, env, executionContext);
}
