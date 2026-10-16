import type { DatabasePinger } from "./module/health/domain/health";
import { createHubApp } from "./platform/bootstrap/app";

const unavailableDatabase: DatabasePinger = {
  async ping() {
    throw new Error("OpenAPI generation does not execute request handlers");
  },
};

export function createHubOpenApiDocument() {
  return createHubApp(unavailableDatabase).getOpenAPI31Document({
    openapi: "3.1.0",
    info: {
      title: "Wayline Hub API",
      version: "0.1.0",
      description: "Wayline Hub 组织服务接口。",
    },
  });
}
