import { OpenAPIHono } from "@hono/zod-openapi";
import { createHealthRouter, type ReadinessProbe } from "@wayline/platform/health";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { errorResponse } from "@wayline/platform/http/response";
import { createAdminAgentPromptRouter } from "../../module/agent-prompt/controller/admin-agent-prompt-router";
import type { AgentPromptRepository } from "../../module/agent-prompt/domain/repository";
import { PostgresAgentPromptRepository } from "../../module/agent-prompt/infra/postgres-agent-prompt-repository";
import { AgentPromptService } from "../../module/agent-prompt/service/agent-prompt-service";
import { createAdminAgentAnalysisResultRouter } from "../../module/analysis-result/controller/admin-agent-analysis-result-router";
import type { AgentAnalysisResultRepository } from "../../module/analysis-result/domain/repository";
import { PostgresAgentAnalysisResultRepository } from "../../module/analysis-result/infra/postgres-agent-analysis-result-repository";
import { AgentAnalysisResultService } from "../../module/analysis-result/service/agent-analysis-result-service";
import { PostgresReadinessProbe } from "../../module/health/infra/postgres-readiness-probe";
import { PostgresClient } from "../database/postgres-client";

export interface AiBindings {
  AI_DATABASE: Hyperdrive;
}

interface AiRepositoryDependencies {
  readiness: ReadinessProbe;
  prompts: AgentPromptRepository;
  analysisResults: AgentAnalysisResultRepository;
}

interface AiServiceDependencies {
  readiness: ReadinessProbe;
  promptService: AgentPromptService;
  analysisResultService: AgentAnalysisResultService;
}

export type AiAppDependencies = AiRepositoryDependencies | AiServiceDependencies;

export function createAiApp(dependencies: AiAppDependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.onError((error, c) => errorResponse(c, error));
  const { promptService, analysisResultService } =
    "promptService" in dependencies
      ? dependencies
      : {
          promptService: new AgentPromptService(dependencies.prompts),
          analysisResultService: new AgentAnalysisResultService(
            dependencies.analysisResults,
            dependencies.prompts,
          ),
        };
  app.route("/", createHealthRouter({ readiness: dependencies.readiness }));
  app.route("/", createAdminAgentPromptRouter(promptService));
  app.route("/", createAdminAgentAnalysisResultRouter(analysisResultService));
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
        analysisResults: new PostgresAgentAnalysisResultRepository(database),
      }),
    };
  }
  return await cached.app.fetch(request, env, executionContext);
}
