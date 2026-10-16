import { OpenAPIHono } from "@hono/zod-openapi";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { errorResponse } from "@wayline/platform/http/response";
import { createHealthRouter } from "../../module/health/controller/health-router";
import type { DatabasePinger } from "../../module/health/domain/health";
import { PostgresDatabasePinger } from "../../module/health/infra/postgres-database-pinger";
import { HealthService } from "../../module/health/service/health-service";
import type { JwksProvider } from "../../module/user/app/dto";
import { createUserRouter } from "../../module/user/controller/user-router";
import type { PasswordHasher } from "../../module/user/domain/password-hasher";
import type { UserRepository } from "../../module/user/domain/repository";
import type { TokenIssuer } from "../../module/user/domain/token-issuer";
import { BcryptPasswordHasher } from "../../module/user/infra/bcrypt-password-hasher";
import { PostgresUserRepository } from "../../module/user/infra/postgres-user-repository";
import { RsaTokenIssuer } from "../../module/user/infra/rsa-token-issuer";
import { UserService } from "../../module/user/service/user-service";
import { PostgresClient } from "../database/postgres-client";

export interface UserBindings {
  DATABASE: Hyperdrive;
  DATABASE_SCHEMA: string;
  JWT_PRIVATE_KEY_PEM: string;
  JWT_KEY_ID: string;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  JWT_ACCESS_TTL_SECONDS: string;
  BCRYPT_COST: string;
}

export interface UserAppDependencies {
  repository: UserRepository;
  hasher: PasswordHasher;
  tokens: TokenIssuer & JwksProvider;
  database: DatabasePinger;
}

export function createUserApp(dependencies: UserAppDependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.onError((error, c) => errorResponse(c, error));
  app.route("/", createHealthRouter(new HealthService(dependencies.database)));
  app.route(
    "/",
    createUserRouter({
      service: new UserService(dependencies.repository, dependencies.hasher, dependencies.tokens),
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
    const database = new PostgresClient(env.DATABASE.connectionString);
    const tokens = new RsaTokenIssuer({
      privateKeyPem: env.JWT_PRIVATE_KEY_PEM,
      kid: env.JWT_KEY_ID,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      ttlSeconds: positiveInteger(env.JWT_ACCESS_TTL_SECONDS, "JWT_ACCESS_TTL_SECONDS"),
    });
    cached = {
      key,
      app: createUserApp({
        repository: new PostgresUserRepository(database, env.DATABASE_SCHEMA),
        hasher: new BcryptPasswordHasher(positiveInteger(env.BCRYPT_COST, "BCRYPT_COST")),
        tokens,
        database: new PostgresDatabasePinger(database),
      }),
    };
  }
  return await cached.app.fetch(request, env, executionContext);
}

function environmentKey(env: UserBindings): string {
  return [
    env.DATABASE.connectionString,
    env.DATABASE_SCHEMA,
    env.JWT_PRIVATE_KEY_PEM,
    env.JWT_KEY_ID,
    env.JWT_ISSUER,
    env.JWT_AUDIENCE,
    env.JWT_ACCESS_TTL_SECONDS,
    env.BCRYPT_COST,
  ].join("\0");
}

export function positiveInteger(input: string, name: string): number {
  const value = Number.parseInt(input, 10);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}
