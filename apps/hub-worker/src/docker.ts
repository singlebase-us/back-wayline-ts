import { requiredEnvironment, startNodeServer } from "@wayline/node-runtime";
import { OssClient } from "@wayline/common/oss-client";
import { OssAvatarStorage } from "./module/developer-profile/infra/oss-avatar-storage";
import { PostgresReadinessProbe } from "./module/health/infra/postgres-readiness-probe";
import { HttpUserDirectory } from "./module/organization/infra/http-user-directory";
import { createResendEmailSender } from "./module/organization/infra/resend-email-sender";
import { createHubApp } from "./platform/bootstrap/app";
import { PostgresClient } from "./platform/database/postgres-client";
import { PostgresHubTransaction } from "./platform/database/postgres-hub-transaction";

const database = new PostgresClient(requiredEnvironment("HUB_DATABASE_URL"));
const userServiceUrl = process.env.HUB_USER_SERVICE_URL;
const httpTransport = { fetch: async (request: Request) => await fetch(request) } as const;
const app = createHubApp({
  agentApiKey: process.env.HUB_AGENT_API_KEY,
  readiness: new PostgresReadinessProbe(database),
  transaction: new PostgresHubTransaction(database),
  avatarStorage: new OssAvatarStorage(
    new OssClient(
      httpTransport,
      requiredEnvironment("HUB_OSS_API_KEY"),
      requiredEnvironment("HUB_OSS_SERVICE_URL"),
    ),
  ),
  userDirectory: userServiceUrl ? new HttpUserDirectory(httpTransport, userServiceUrl) : undefined,
  emailSender: createResendEmailSender(httpTransport, {
    apiKey: process.env.HUB_RESEND_API_KEY,
    fromEmail: process.env.HUB_RESEND_FROM_EMAIL,
    inviteBaseUrl: process.env.HUB_INVITE_BASE_URL,
  }),
});

startNodeServer({
  service: "back-wayline-hub",
  fetch: (request) => app.fetch(request),
});
