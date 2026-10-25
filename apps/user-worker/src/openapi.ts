import type { ReadinessProbe } from "@wayline/platform/health";
import type { CliAuthUseCases } from "./module/cli-auth/service/cli-auth-service";
import type { JwksProvider } from "./module/user/app/dto";
import type { AvatarStorage } from "./module/user/domain/avatar-storage";
import type { AuthTokenProvider } from "./module/user/domain/auth-token-provider";
import type { PasswordHasher } from "./module/user/domain/password-hasher";
import type { UserRepository } from "./module/user/domain/repository";
import { createUserApp } from "./platform/bootstrap/app";

const unavailable = (): never => {
  throw new Error("OpenAPI generation does not execute request handlers");
};

const repository: UserRepository = {
  createHubUser: unavailable,
  createAdminUser: unavailable,
  findHubUserById: unavailable,
  findHubUserByEmail: unavailable,
  findHubUsersByIds: unavailable,
  findAdminUserById: unavailable,
  findAdminUserByEmail: unavailable,
  listHubUsers: unavailable,
  listAdminUsers: unavailable,
  resolveHubUserByOAuthIdentity: unavailable,
  updateHubUser: unavailable,
  updateAdminUser: unavailable,
  softDeleteHubUser: unavailable,
  softDeleteAdminUser: unavailable,
  updateHubUserAvatar: unavailable,
  updateHubUserContactInfo: unavailable,
  recordLogin: unavailable,
  revokeRefreshToken: unavailable,
  isRefreshTokenRevoked: unavailable,
  findSessionRevokedAt: unavailable,
  findPasswordResetRequestsSince: unavailable,
  createPasswordReset: unavailable,
  recordPasswordResetDelivery: unavailable,
  findUsablePasswordReset: unavailable,
  consumePasswordReset: unavailable,
};

const hasher: PasswordHasher = { hash: unavailable, compare: unavailable };
const tokens: AuthTokenProvider & JwksProvider = {
  issueAccess: unavailable,
  issueCliAccess: unavailable,
  issueRefresh: unavailable,
  verifyRefresh: unavailable,
  jwks: unavailable,
};
const cliAuth: CliAuthUseCases = {
  createDeviceAuthorization: unavailable,
  inspectDeviceAuthorization: unavailable,
  decideDeviceAuthorization: unavailable,
  exchangeDeviceCode: unavailable,
  refresh: unavailable,
  getSession: unavailable,
  revokeSession: unavailable,
};
const readiness: ReadinessProbe = { check: unavailable };
const avatarStorage: AvatarStorage = {
  upload: unavailable,
  verifyObject: unavailable,
};

export function createUserOpenApiDocument() {
  const app = createUserApp({ repository, hasher, tokens, readiness, avatarStorage, cliAuth });
  app.openAPIRegistry.registerComponent("securitySchemes", "BearerAuth", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
  });
  return app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: {
      title: "Wayline User API",
      version: "1.0.0",
      description: "Hub 用户注册登录、管理员登录与 JWT 公钥服务。",
    },
  });
}
