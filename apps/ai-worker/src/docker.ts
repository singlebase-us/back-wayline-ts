import { requiredEnvironment, startNodeServer } from "@wayline/node-runtime";
import { PostgresAgentPromptRepository } from "./module/agent-prompt/infra/postgres-agent-prompt-repository";
import { PostgresAgentAnalysisResultRepository } from "./module/analysis-result/infra/postgres-agent-analysis-result-repository";
import { PostgresReadinessProbe } from "./module/health/infra/postgres-readiness-probe";
import { createAiApp } from "./platform/bootstrap/app";
import { PostgresClient } from "./platform/database/postgres-client";

const database = new PostgresClient(requiredEnvironment("AI_DATABASE_URL"));
const app = createAiApp({
  readiness: new PostgresReadinessProbe(database),
  prompts: new PostgresAgentPromptRepository(database),
  analysisResults: new PostgresAgentAnalysisResultRepository(database),
});

startNodeServer({
  service: "back-wayline-ai",
  fetch: (request) => app.fetch(request),
});
