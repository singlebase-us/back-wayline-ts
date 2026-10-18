import { requiredEnvironment, startNodeServer } from "@wayline/node-runtime";
import { PostgresDatabasePinger } from "./module/health/infra/postgres-database-pinger";
import { createHubApp } from "./platform/bootstrap/app";
import { PostgresClient } from "./platform/database/postgres-client";

const database = new PostgresClient(requiredEnvironment("HUB_DATABASE_URL"));
const app = createHubApp(new PostgresDatabasePinger(database));

startNodeServer({
  service: "back-wayline-hub",
  fetch: (request) => app.fetch(request),
});
