import {
  environment,
  integerEnvironment,
  readRequiredFile,
  requiredEnvironment,
  startNodeServer,
} from "@wayline/node-runtime";
import { OssClient } from "@wayline/common/oss-client";
import { PostgresReadinessProbe } from "./module/health/infra/postgres-readiness-probe";
import { PostgresCliAuthRepository } from "./module/cli-auth/infra/postgres-cli-auth-repository";
import { WebCryptoCliSecretProvider } from "./module/cli-auth/infra/web-crypto-secret-provider";
import { CliAuthService } from "./module/cli-auth/service/cli-auth-service";
import { BcryptPasswordHasher } from "./module/user/infra/bcrypt-password-hasher";
import { OssAvatarStorage } from "./module/user/infra/oss-avatar-storage";
import { createOAuthProviders } from "./module/user/infra/oauth-providers";
import { PostgresUserRepository } from "./module/user/infra/postgres-user-repository";
import { RsaAuthTokenProvider } from "./module/user/infra/rsa-auth-token-provider";
import { createUserApp } from "./platform/bootstrap/app";
import { PostgresClient } from "./platform/database/postgres-client";
import { createPasswordResetEmailSender } from "./module/user/infra/resend-email-sender";

const database = new PostgresClient(requiredEnvironment("USER_DATABASE_URL"));
const databaseSchema = environment("USER_DATABASE_SCHEMA", "user");
const userRepository = new PostgresUserRepository(database, databaseSchema);
const accessAudience = environment("USER_JWT_AUDIENCE", "wayline-api");
const tokens = new RsaAuthTokenProvider({
  privateKeyPem: readRequiredFile("USER_JWT_PRIVATE_KEY_FILE"),
  kid: environment("USER_JWT_KEY_ID", "wayline-jwt-1"),
  issuer: environment("USER_JWT_ISSUER", "wayline"),
  accessAudience,
  refreshAudience: environment("USER_JWT_REFRESH_AUDIENCE", `${accessAudience}:refresh`),
  accessTtlSeconds: integerEnvironment("USER_JWT_ACCESS_TTL_SECONDS", 900),
  hubRefreshTtlSeconds: integerEnvironment("USER_JWT_HUB_REFRESH_TTL_SECONDS", 2_592_000),
  adminRefreshTtlSeconds: integerEnvironment("USER_JWT_ADMIN_REFRESH_TTL_SECONDS", 604_800),
  cliAccessTtlSeconds: integerEnvironment("USER_CLI_ACCESS_TTL_SECONDS", 600),
});
const app = createUserApp({
  repository: userRepository,
  hasher: new BcryptPasswordHasher(integerEnvironment("USER_BCRYPT_COST", 12)),
  tokens,
  passwordResetEmailSender: createPasswordResetEmailSender(
    { fetch: (request) => fetch(request) },
    {
      apiKey: process.env.USER_RESEND_API_KEY,
      fromEmail: process.env.USER_RESEND_FROM_EMAIL,
      baseUrl: process.env.USER_RESET_BASE_URL,
    },
  ),
  hubRefreshTtlSeconds: integerEnvironment("USER_JWT_HUB_REFRESH_TTL_SECONDS", 2_592_000),
  readiness: new PostgresReadinessProbe(database),
  avatarStorage: new OssAvatarStorage(
    new OssClient(
      { fetch: async (request) => await fetch(request) },
      requiredEnvironment("USER_OSS_SERVICE_URL"),
    ),
  ),
  oauthProviders: createOAuthProviders({
    googleClientId: process.env.USER_GOOGLE_CLIENT_ID,
    githubClientId: process.env.USER_GITHUB_CLIENT_ID,
    githubClientSecret: process.env.USER_GITHUB_CLIENT_SECRET,
    githubRedirectUri: process.env.USER_GITHUB_REDIRECT_URI,
  }),
  registrationInviteCodes: process.env.USER_REGISTRATION_INVITE_CODES,
  cliAuth: new CliAuthService(
    new PostgresCliAuthRepository(database, databaseSchema),
    userRepository,
    tokens,
    new WebCryptoCliSecretProvider(requiredEnvironment("USER_CLI_TOKEN_HMAC_SECRET")),
    {
      verificationUri: environment(
        "USER_CLI_VERIFICATION_URI",
        "http://localhost:5173/cli/activate",
      ),
      deviceAuthorizationTtlSeconds: integerEnvironment("USER_CLI_DEVICE_TTL_SECONDS", 600),
      devicePollIntervalSeconds: integerEnvironment("USER_CLI_POLL_INTERVAL_SECONDS", 5),
      sessionAbsoluteTtlSeconds: integerEnvironment(
        "USER_CLI_SESSION_ABSOLUTE_TTL_SECONDS",
        2_592_000,
      ),
      sessionIdleTtlSeconds: integerEnvironment("USER_CLI_SESSION_IDLE_TTL_SECONDS", 604_800),
    },
  ),
});

startNodeServer({
  service: "back-wayline-user",
  fetch: (request) => app.fetch(request),
});
