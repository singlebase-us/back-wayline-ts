import {
  environment,
  integerEnvironment,
  readRequiredFile,
  requiredEnvironment,
  startNodeServer,
} from "@wayline/node-runtime";
import { OssClient } from "@wayline/common/oss-client";
import { PostgresDatabasePinger } from "./module/health/infra/postgres-database-pinger";
import { BcryptPasswordHasher } from "./module/user/infra/bcrypt-password-hasher";
import { OssAvatarStorage } from "./module/user/infra/oss-avatar-storage";
import { PostgresUserRepository } from "./module/user/infra/postgres-user-repository";
import { RsaTokenIssuer } from "./module/user/infra/rsa-token-issuer";
import { createUserApp } from "./platform/bootstrap/app";
import { PostgresClient } from "./platform/database/postgres-client";

const database = new PostgresClient(requiredEnvironment("USER_DATABASE_URL"));
const tokens = new RsaTokenIssuer({
  privateKeyPem: readRequiredFile("USER_JWT_PRIVATE_KEY_FILE"),
  kid: environment("USER_JWT_KEY_ID", "wayline-jwt-1"),
  issuer: environment("USER_JWT_ISSUER", "wayline"),
  audience: environment("USER_JWT_AUDIENCE", "wayline-api"),
  ttlSeconds: integerEnvironment("USER_JWT_ACCESS_TTL_SECONDS", 3600),
});
const app = createUserApp({
  repository: new PostgresUserRepository(database, environment("USER_DATABASE_SCHEMA", "user")),
  hasher: new BcryptPasswordHasher(integerEnvironment("USER_BCRYPT_COST", 12)),
  tokens,
  database: new PostgresDatabasePinger(database),
  avatarStorage: new OssAvatarStorage(
    new OssClient(
      { fetch: async (request) => await fetch(request) },
      requiredEnvironment("USER_OSS_API_KEY"),
      requiredEnvironment("USER_OSS_SERVICE_URL"),
    ),
  ),
});

startNodeServer({
  service: "back-wayline-user",
  fetch: (request) => app.fetch(request),
});
