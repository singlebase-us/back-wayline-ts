import { OpenAPIHono } from "@hono/zod-openapi";
import { OssClient, type OssTransport } from "@wayline/common/oss-client";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { errorResponse } from "@wayline/platform/http/response";
import { createHealthRouter } from "../../module/health/controller/health-router";
import type { DatabasePinger } from "../../module/health/domain/health";
import { PostgresDatabasePinger } from "../../module/health/infra/postgres-database-pinger";
import { HealthService } from "../../module/health/service/health-service";
import type { JwksProvider } from "../../module/user/app/dto";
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

export interface UserBindings {
  USER_DATABASE: Hyperdrive;
  USER_DATABASE_SCHEMA: string;
  USER_JWT_PRIVATE_KEY_PEM: string;
  USER_JWT_KEY_ID: string;
  USER_JWT_ISSUER: string;
  USER_JWT_AUDIENCE: string;
  USER_JWT_REFRESH_AUDIENCE?: string;
  USER_JWT_ACCESS_TTL_SECONDS: string;
  USER_JWT_HUB_REFRESH_TTL_SECONDS?: string;
  USER_JWT_ADMIN_REFRESH_TTL_SECONDS?: string;
  USER_BCRYPT_COST: string;
  USER_GOOGLE_CLIENT_ID?: string;
  USER_GITHUB_CLIENT_ID?: string;
  USER_GITHUB_CLIENT_SECRET?: string;
  USER_GITHUB_REDIRECT_URI?: string;
  USER_OSS_SERVICE: OssTransport;
  USER_OSS_API_KEY: string;
}

export interface UserAppDependencies {
  repository: UserRepository;
  hasher: PasswordHasher;
  tokens: AuthTokenProvider & JwksProvider;
  database: DatabasePinger;
  avatarStorage: AvatarStorage;
  oauthProviders?: OAuthProviders;
}

export function createUserApp(dependencies: UserAppDependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.onError((error, c) => errorResponse(c, error));
  app.route("/", createHealthRouter(new HealthService(dependencies.database)));
  app.route(
    "/",
    createUserRouter({
      service: new UserService(
        dependencies.repository,
        dependencies.hasher,
        new PasswordValidator(),
        dependencies.tokens,
        dependencies.avatarStorage,
        dependencies.oauthProviders,
      ),
      jwks: dependencies.tokens,
    }),
  );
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
    });
    cached = {
      key,
      app: createUserApp({
        repository: new PostgresUserRepository(database, env.USER_DATABASE_SCHEMA),
        hasher: new BcryptPasswordHasher(positiveInteger(env.USER_BCRYPT_COST, "USER_BCRYPT_COST")),
        tokens,
        database: new PostgresDatabasePinger(database),
        avatarStorage: new OssAvatarStorage(
          new OssClient(env.USER_OSS_SERVICE, env.USER_OSS_API_KEY),
        ),
        oauthProviders: createOAuthProviders({
          googleClientId: env.USER_GOOGLE_CLIENT_ID,
          githubClientId: env.USER_GITHUB_CLIENT_ID,
          githubClientSecret: env.USER_GITHUB_CLIENT_SECRET,
          githubRedirectUri: env.USER_GITHUB_REDIRECT_URI,
        }),
      }),
    };
  }
  return await cached.app.fetch(request, env, executionContext);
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
    env.USER_JWT_HUB_REFRESH_TTL_SECONDS,
    env.USER_JWT_ADMIN_REFRESH_TTL_SECONDS,
    env.USER_BCRYPT_COST,
    env.USER_GOOGLE_CLIENT_ID,
    env.USER_GITHUB_CLIENT_ID,
    env.USER_GITHUB_CLIENT_SECRET,
    env.USER_GITHUB_REDIRECT_URI,
    env.USER_OSS_API_KEY,
  ].join("\0");
}

export function positiveInteger(input: string, name: string): number {
  const value = Number.parseInt(input, 10);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}
