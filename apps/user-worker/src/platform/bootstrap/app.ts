import { OpenAPIHono } from "@hono/zod-openapi";
import { OssClient, type OssTransport } from "@wayline/common/oss-client";
import { createHealthRouter, type ReadinessProbe } from "@wayline/platform/health";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { errorResponse } from "@wayline/platform/http/response";
import { PostgresReadinessProbe } from "../../module/health/infra/postgres-readiness-probe";
import { createCliAuthRouter } from "../../module/cli-auth/controller/cli-auth-router";
import { PostgresCliAuthRepository } from "../../module/cli-auth/infra/postgres-cli-auth-repository";
import { WebCryptoCliSecretProvider } from "../../module/cli-auth/infra/web-crypto-secret-provider";
import {
  CliAuthService,
  type CliAuthUseCases,
} from "../../module/cli-auth/service/cli-auth-service";
import type { JwksProvider } from "../../module/user/app/dto";
import { createAdminHubUserRouter } from "../../module/user/controller/admin-hub-user-router";
import { createAdminUserRouter } from "../../module/user/controller/admin-user-router";
import { createInternalHubUserRouter } from "../../module/user/controller/internal-hub-user-router";
import { createUserRouter } from "../../module/user/controller/user-router";
import type { PasswordHasher } from "../../module/user/domain/password-hasher";
import type { AvatarStorage } from "../../module/user/domain/avatar-storage";
import type { AuthTokenProvider } from "../../module/user/domain/auth-token-provider";
import type { OAuthProviders } from "../../module/user/domain/oauth";
import type { UserRepository } from "../../module/user/domain/repository";
import { BcryptPasswordHasher } from "../../module/user/infra/bcrypt-password-hasher";
import { OssAvatarStorage } from "../../module/user/infra/oss-avatar-storage";
import { createOAuthProviders } from "../../module/user/infra/oauth-providers";
import { PasswordValidator } from "../../module/user/infra/password-validator";
import { PostgresUserRepository } from "../../module/user/infra/postgres-user-repository";
import { RsaAuthTokenProvider } from "../../module/user/infra/rsa-auth-token-provider";
import { UserService } from "../../module/user/service/user-service";
import { PostgresClient } from "../database/postgres-client";
import { createPasswordResetRouter } from "../../module/user/controller/password-reset-router";
import { PasswordResetService } from "../../module/user/service/password-reset-service";
import type { PasswordResetEmailSender } from "../../module/user/domain/password-reset-email";
import { createPasswordResetEmailSender } from "../../module/user/infra/resend-email-sender";

export interface UserBindings {
  USER_DATABASE: Hyperdrive;
  USER_DATABASE_SCHEMA: string;
  USER_JWT_PRIVATE_KEY_PEM: string;
  USER_JWT_KEY_ID: string;
  USER_JWT_ISSUER: string;
  USER_JWT_AUDIENCE: string;
  USER_JWT_REFRESH_AUDIENCE?: string;
  USER_JWT_ACCESS_TTL_SECONDS: string;
  USER_CLI_ACCESS_TTL_SECONDS?: string;
  USER_CLI_TOKEN_HMAC_SECRET: string;
  USER_CLI_VERIFICATION_URI?: string;
  USER_CLI_DEVICE_TTL_SECONDS?: string;
  USER_CLI_POLL_INTERVAL_SECONDS?: string;
  USER_CLI_SESSION_ABSOLUTE_TTL_SECONDS?: string;
  USER_CLI_SESSION_IDLE_TTL_SECONDS?: string;
  USER_JWT_HUB_REFRESH_TTL_SECONDS?: string;
  USER_JWT_ADMIN_REFRESH_TTL_SECONDS?: string;
  USER_BCRYPT_COST: string;
  USER_GOOGLE_CLIENT_ID?: string;
  USER_GITHUB_CLIENT_ID?: string;
  USER_GITHUB_CLIENT_SECRET?: string;
  USER_GITHUB_REDIRECT_URI?: string;
  USER_OSS_SERVICE: OssTransport;
  USER_RESEND_API_KEY?: string;
  USER_RESEND_FROM_EMAIL?: string;
  USER_RESET_BASE_URL?: string;
  USER_REGISTRATION_INVITE_CODES?: string;
}

interface UserRepositoryDependencies {
  passwordResetEmailSender?: PasswordResetEmailSender | undefined;
  hubRefreshTtlSeconds?: number;
  repository: UserRepository;
  hasher: PasswordHasher;
  tokens: AuthTokenProvider & JwksProvider;
  readiness: ReadinessProbe;
  avatarStorage: AvatarStorage;
  oauthProviders?: OAuthProviders;
  cliAuth: CliAuthUseCases;
  registrationInviteCodes?: string | undefined;
}

interface UserServiceDependencies {
  passwordReset?: PasswordResetService;
  readiness: ReadinessProbe;
  service: UserService;
  jwks: JwksProvider;
  cliAuth: CliAuthUseCases;
}

export type UserAppDependencies = UserRepositoryDependencies | UserServiceDependencies;

export function createUserApp(dependencies: UserAppDependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.onError((error, c) => errorResponse(c, error));
  app.route("/", createHealthRouter({ readiness: dependencies.readiness }));
  const { service, jwks } =
    "service" in dependencies
      ? dependencies
      : {
          service: new UserService(
            dependencies.repository,
            dependencies.hasher,
            new PasswordValidator(),
            dependencies.tokens,
            dependencies.avatarStorage,
            dependencies.oauthProviders,
            undefined,
            parseInviteCodes(dependencies.registrationInviteCodes),
          ),
          jwks: dependencies.tokens,
        };
  app.route("/", createUserRouter({ service, jwks }));
  app.route(
    "/",
    createPasswordResetRouter(
      "service" in dependencies
        ? dependencies.passwordReset
        : new PasswordResetService(
            dependencies.repository,
            dependencies.hasher,
            new PasswordValidator(),
            dependencies.passwordResetEmailSender,
            dependencies.hubRefreshTtlSeconds,
          ),
    ),
  );
  app.route("/", createCliAuthRouter(dependencies.cliAuth));
  app.route("/", createAdminUserRouter(service));
  app.route("/", createAdminHubUserRouter(service));
  app.route("/", createInternalHubUserRouter(service));
  return app;
}

let cached: { key: string; app: OpenAPIHono } | undefined;

export async function fetchUserWorker(
  request: Request,
  env: UserBindings,
  executionContext: ExecutionContext,
): Promise<Response> {
  const key = environmentKey(env);
  if (!cached || cached.key !== key) {
    const database = new PostgresClient(env.USER_DATABASE.connectionString);
    const userRepository = new PostgresUserRepository(database, env.USER_DATABASE_SCHEMA);
    const tokens = new RsaAuthTokenProvider({
      privateKeyPem: env.USER_JWT_PRIVATE_KEY_PEM,
      kid: env.USER_JWT_KEY_ID,
      issuer: env.USER_JWT_ISSUER,
      accessAudience: env.USER_JWT_AUDIENCE,
      refreshAudience: env.USER_JWT_REFRESH_AUDIENCE ?? `${env.USER_JWT_AUDIENCE}:refresh`,
      accessTtlSeconds: positiveInteger(
        env.USER_JWT_ACCESS_TTL_SECONDS,
        "USER_JWT_ACCESS_TTL_SECONDS",
      ),
      hubRefreshTtlSeconds: positiveInteger(
        env.USER_JWT_HUB_REFRESH_TTL_SECONDS ?? "2592000",
        "USER_JWT_HUB_REFRESH_TTL_SECONDS",
      ),
      adminRefreshTtlSeconds: positiveInteger(
        env.USER_JWT_ADMIN_REFRESH_TTL_SECONDS ?? "604800",
        "USER_JWT_ADMIN_REFRESH_TTL_SECONDS",
      ),
      cliAccessTtlSeconds: positiveInteger(
        env.USER_CLI_ACCESS_TTL_SECONDS ?? "600",
        "USER_CLI_ACCESS_TTL_SECONDS",
      ),
    });
    cached = {
      key,
      app: createUserApp({
        repository: userRepository,
        hasher: new BcryptPasswordHasher(positiveInteger(env.USER_BCRYPT_COST, "USER_BCRYPT_COST")),
        tokens,
        passwordResetEmailSender: createPasswordResetEmailSender(
          { fetch: (request) => fetch(request) },
          {
            apiKey: env.USER_RESEND_API_KEY,
            fromEmail: env.USER_RESEND_FROM_EMAIL,
            baseUrl: env.USER_RESET_BASE_URL,
          },
        ),
        hubRefreshTtlSeconds: positiveInteger(
          env.USER_JWT_HUB_REFRESH_TTL_SECONDS ?? "2592000",
          "USER_JWT_HUB_REFRESH_TTL_SECONDS",
        ),
        readiness: new PostgresReadinessProbe(database),
        avatarStorage: new OssAvatarStorage(new OssClient(env.USER_OSS_SERVICE)),
        oauthProviders: createOAuthProviders({
          googleClientId: env.USER_GOOGLE_CLIENT_ID,
          githubClientId: env.USER_GITHUB_CLIENT_ID,
          githubClientSecret: env.USER_GITHUB_CLIENT_SECRET,
          githubRedirectUri: env.USER_GITHUB_REDIRECT_URI,
        }),
        cliAuth: createCliAuthService(database, userRepository, tokens, env),
        registrationInviteCodes: env.USER_REGISTRATION_INVITE_CODES,
      }),
    };
  }
  return await cached.app.fetch(request, env, executionContext);
}

function createCliAuthService(
  database: PostgresClient,
  users: UserRepository,
  tokens: AuthTokenProvider,
  env: UserBindings,
): CliAuthService {
  return new CliAuthService(
    new PostgresCliAuthRepository(database, env.USER_DATABASE_SCHEMA),
    users,
    tokens,
    new WebCryptoCliSecretProvider(env.USER_CLI_TOKEN_HMAC_SECRET),
    {
      verificationUri: httpUrl(env.USER_CLI_VERIFICATION_URI, "USER_CLI_VERIFICATION_URI"),
      deviceAuthorizationTtlSeconds: positiveInteger(
        env.USER_CLI_DEVICE_TTL_SECONDS ?? "600",
        "USER_CLI_DEVICE_TTL_SECONDS",
      ),
      devicePollIntervalSeconds: positiveInteger(
        env.USER_CLI_POLL_INTERVAL_SECONDS ?? "5",
        "USER_CLI_POLL_INTERVAL_SECONDS",
      ),
      sessionAbsoluteTtlSeconds: positiveInteger(
        env.USER_CLI_SESSION_ABSOLUTE_TTL_SECONDS ?? "2592000",
        "USER_CLI_SESSION_ABSOLUTE_TTL_SECONDS",
      ),
      sessionIdleTtlSeconds: positiveInteger(
        env.USER_CLI_SESSION_IDLE_TTL_SECONDS ?? "604800",
        "USER_CLI_SESSION_IDLE_TTL_SECONDS",
      ),
    },
  );
}

function environmentKey(env: UserBindings): string {
  return [
    env.USER_DATABASE.connectionString,
    env.USER_DATABASE_SCHEMA,
    env.USER_JWT_PRIVATE_KEY_PEM,
    env.USER_JWT_KEY_ID,
    env.USER_JWT_ISSUER,
    env.USER_JWT_AUDIENCE,
    env.USER_JWT_REFRESH_AUDIENCE,
    env.USER_JWT_ACCESS_TTL_SECONDS,
    env.USER_CLI_ACCESS_TTL_SECONDS,
    env.USER_CLI_TOKEN_HMAC_SECRET,
    env.USER_CLI_VERIFICATION_URI,
    env.USER_CLI_DEVICE_TTL_SECONDS,
    env.USER_CLI_POLL_INTERVAL_SECONDS,
    env.USER_CLI_SESSION_ABSOLUTE_TTL_SECONDS,
    env.USER_CLI_SESSION_IDLE_TTL_SECONDS,
    env.USER_JWT_HUB_REFRESH_TTL_SECONDS,
    env.USER_JWT_ADMIN_REFRESH_TTL_SECONDS,
    env.USER_BCRYPT_COST,
    env.USER_GOOGLE_CLIENT_ID,
    env.USER_GITHUB_CLIENT_ID,
    env.USER_GITHUB_CLIENT_SECRET,
    env.USER_GITHUB_REDIRECT_URI,
    env.USER_RESEND_API_KEY,
    env.USER_RESEND_FROM_EMAIL,
    env.USER_RESET_BASE_URL,
    env.USER_REGISTRATION_INVITE_CODES,
  ].join("\0");
}

/** Comma-separated invite codes; empty or unset leaves registration open. */
export function parseInviteCodes(input: string | undefined): ReadonlySet<string> {
  return new Set(
    (input ?? "")
      .split(",")
      .map((code) => code.trim())
      .filter((code) => code.length > 0),
  );
}

export function positiveInteger(input: string, name: string): number {
  const value = Number.parseInt(input, 10);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

function httpUrl(input: string | undefined, name: string): string {
  if (!input?.trim()) throw new Error(`${name} must be configured`);
  const url = new URL(input);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`${name} must use http or https`);
  }
  return url.toString();
}
