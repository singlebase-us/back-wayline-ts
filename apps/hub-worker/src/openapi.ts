import type { ReadinessProbe } from "@wayline/platform/health";
import type { AvatarStorage } from "./module/developer-profile/domain/avatar-storage";
import type { HubTransaction } from "./platform/database/hub-repositories";
import { createHubApp } from "./platform/bootstrap/app";

const unavailableReadiness: ReadinessProbe = {
  async check() {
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
    readiness: unavailableReadiness,
    transaction: unavailableTransaction,
    avatarStorage: unavailableAvatarStorage,
  });
  app.openAPIRegistry.registerComponent("securitySchemes", "BearerAuth", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
  });
  app.openAPIRegistry.registerComponent("securitySchemes", "InternalApiKey", {
    type: "apiKey",
    in: "header",
    name: "X-Internal-API-Key",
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
