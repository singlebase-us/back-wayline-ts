import { OpenAPIHono } from "@hono/zod-openapi";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { errorResponse } from "@wayline/platform/http/response";
import { createAdminDeveloperProfileRouter } from "../../module/developer-profile/controller/admin-developer-profile-router";
import { createDeveloperProfileRouter } from "../../module/developer-profile/controller/developer-profile-router";
import { DeveloperProfileService } from "../../module/developer-profile/service/developer-profile-service";
import { createHealthRouter } from "../../module/health/controller/health-router";
import type { DatabasePinger } from "../../module/health/domain/health";
import { PostgresDatabasePinger } from "../../module/health/infra/postgres-database-pinger";
import { HealthService } from "../../module/health/service/health-service";
import { createAdminOrganizationRouter } from "../../module/organization/controller/admin-organization-router";
import { createOrganizationRouter } from "../../module/organization/controller/organization-router";
import { OrganizationService } from "../../module/organization/service/organization-service";
import type { HubTransaction } from "../../module/shared/app/transaction";
import { PostgresClient } from "../database/postgres-client";
import { PostgresHubTransaction } from "../database/postgres-hub-transaction";

export interface HubBindings {
  HUB_DATABASE: Hyperdrive;
}

export interface HubAppDependencies {
  database: DatabasePinger;
  transaction: HubTransaction;
}

export function createHubApp(dependencies: HubAppDependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.onError((error, c) => errorResponse(c, error));
  const organizationService = new OrganizationService(dependencies.transaction);
  const developerProfileService = new DeveloperProfileService(dependencies.transaction);
  app.route("/", createHealthRouter(new HealthService(dependencies.database)));
  app.route("/", createOrganizationRouter(organizationService));
  app.route("/", createAdminOrganizationRouter(organizationService));
  app.route("/", createDeveloperProfileRouter(developerProfileService));
  app.route("/", createAdminDeveloperProfileRouter(developerProfileService));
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
      app: createHubApp({
        database: new PostgresDatabasePinger(database),
        transaction: new PostgresHubTransaction(database),
      }),
    };
  }
  return await cached.app.fetch(request, env, executionContext);
}
