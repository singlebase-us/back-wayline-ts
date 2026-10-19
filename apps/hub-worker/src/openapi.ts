import type { DatabasePinger } from "./module/health/domain/health";
import type { AvatarStorage } from "./module/developer-profile/domain/avatar-storage";
import type { HubTransaction } from "./module/shared/app/transaction";
import { createHubApp } from "./platform/bootstrap/app";

const unavailableDatabase: DatabasePinger = {
  async ping() {
    throw new Error("OpenAPI generation does not execute request handlers");
  },
};

const unavailableTransaction: HubTransaction = {
  async run() {
    throw new Error("OpenAPI generation does not execute request handlers");
  },
};

const unavailableAvatarStorage: AvatarStorage = {
  async upload() {
    throw new Error("OpenAPI generation does not execute request handlers");
  },
  async verifyObject() {
    throw new Error("OpenAPI generation does not execute request handlers");
  },
};

export function createHubOpenApiDocument() {
  const app = createHubApp({
    database: unavailableDatabase,
    transaction: unavailableTransaction,
    avatarStorage: unavailableAvatarStorage,
  });
  app.openAPIRegistry.registerComponent("securitySchemes", "BearerAuth", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
  });
  return app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: {
      title: "Wayline Hub API",
      version: "0.1.0",
      description: "Wayline Hub 组织服务接口。",
    },
  });
}
