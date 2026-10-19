import { OpenAPIHono } from "@hono/zod-openapi";
import { OssClient, type OssTransport } from "@wayline/common/oss-client";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { errorResponse } from "@wayline/platform/http/response";
import { createAdminDeveloperProfileRouter } from "../../module/developer-profile/controller/admin-developer-profile-router";
import { createDeveloperProfileRouter } from "../../module/developer-profile/controller/developer-profile-router";
import type { AvatarStorage } from "../../module/developer-profile/domain/avatar-storage";
import { OssAvatarStorage } from "../../module/developer-profile/infra/oss-avatar-storage";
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
  HUB_OSS_SERVICE: OssTransport;
  HUB_OSS_API_KEY: string;
}

export interface HubAppDependencies {
  database: DatabasePinger;
  transaction: HubTransaction;
  avatarStorage: AvatarStorage;
}

export function createHubApp(dependencies: HubAppDependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.onError((error, c) => errorResponse(c, error));
  const organizationService = new OrganizationService(dependencies.transaction);
  const developerProfileService = new DeveloperProfileService(
    dependencies.transaction,
    dependencies.avatarStorage,
  );
  app.route("/", createHealthRouter(new HealthService(dependencies.database)));
  app.route("/", createOrganizationRouter(organizationService));
  app.route("/", createAdminOrganizationRouter(organizationService));
  app.route("/", createDeveloperProfileRouter(developerProfileService));
  app.route("/", createAdminDeveloperProfileRouter(developerProfileService));
  return app;
}

let cached: { key: string; app: OpenAPIHono } | undefined;

export async function fetchHubWorker(
  request: Request,
  env: HubBindings,
  executionContext: ExecutionContext,
): Promise<Response> {
  const key = [env.HUB_DATABASE.connectionString, env.HUB_OSS_API_KEY].join("\0");
  if (!cached || cached.key !== key) {
    const database = new PostgresClient(env.HUB_DATABASE.connectionString);
    cached = {
      key,
      app: createHubApp({
        database: new PostgresDatabasePinger(database),
        transaction: new PostgresHubTransaction(database),
        avatarStorage: new OssAvatarStorage(
          new OssClient(env.HUB_OSS_SERVICE, env.HUB_OSS_API_KEY),
        ),
      }),
    };
  }
  return await cached.app.fetch(request, env, executionContext);
}
