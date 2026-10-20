import { requiredEnvironment, startNodeServer } from "@wayline/node-runtime";
import { PostgresReadinessProbe } from "./module/health/infra/postgres-readiness-probe";
import { createAiApp } from "./platform/bootstrap/app";
import { PostgresClient } from "./platform/database/postgres-client";

const database = new PostgresClient(requiredEnvironment("AI_DATABASE_URL"));
const app = createAiApp({ readiness: new PostgresReadinessProbe(database) });

startNodeServer({
  service: "back-wayline-ai",
  fetch: (request) => app.fetch(request),
});
