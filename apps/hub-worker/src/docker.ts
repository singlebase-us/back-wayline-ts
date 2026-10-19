import { requiredEnvironment, startNodeServer } from "@wayline/node-runtime";
import { PostgresDatabasePinger } from "./module/health/infra/postgres-database-pinger";
import { createHubApp } from "./platform/bootstrap/app";
import { PostgresClient } from "./platform/database/postgres-client";
import { PostgresHubTransaction } from "./platform/database/postgres-hub-transaction";

const database = new PostgresClient(requiredEnvironment("HUB_DATABASE_URL"));
const app = createHubApp({
  database: new PostgresDatabasePinger(database),
  transaction: new PostgresHubTransaction(database),
});

startNodeServer({
  service: "back-wayline-hub",
  fetch: (request) => app.fetch(request),
});
