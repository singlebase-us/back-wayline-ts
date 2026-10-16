import {
  environment,
  integerEnvironment,
  readRequiredFile,
  requiredEnvironment,
  startNodeServer,
} from "@wayline/node-runtime";
import { PostgresDatabasePinger } from "./module/health/infra/postgres-database-pinger";
import { BcryptPasswordHasher } from "./module/user/infra/bcrypt-password-hasher";
import { PostgresUserRepository } from "./module/user/infra/postgres-user-repository";
import { RsaTokenIssuer } from "./module/user/infra/rsa-token-issuer";
import { createUserApp } from "./platform/bootstrap/app";
import { PostgresClient } from "./platform/database/postgres-client";

const database = new PostgresClient(requiredEnvironment("DATABASE_URL"));
const tokens = new RsaTokenIssuer({
  privateKeyPem: readRequiredFile("JWT_PRIVATE_KEY_FILE"),
  kid: environment("JWT_KEY_ID", "wayline-jwt-1"),
  issuer: environment("JWT_ISSUER", "wayline"),
  audience: environment("JWT_AUDIENCE", "wayline-api"),
  ttlSeconds: integerEnvironment("JWT_ACCESS_TTL_SECONDS", 3600),
});
const app = createUserApp({
  repository: new PostgresUserRepository(database, environment("DATABASE_SCHEMA", "user")),
  hasher: new BcryptPasswordHasher(integerEnvironment("BCRYPT_COST", 12)),
  tokens,
  database: new PostgresDatabasePinger(database),
});

startNodeServer({
  service: "back-wayline-user",
  fetch: (request) => app.fetch(request),
});
