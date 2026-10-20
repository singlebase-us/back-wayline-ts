import { createAiApp } from "./platform/bootstrap/app";

const unavailable = (): never => {
  throw new Error("OpenAPI generation does not execute request handlers");
};

const prompts = {
  createInitialVersion: unavailable,
  createVersion: unavailable,
  rollback: unavailable,
  findActiveById: unavailable,
  findLatest: unavailable,
  findVersion: unavailable,
  listLatest: unavailable,
  listVersions: unavailable,
  softDelete: unavailable,
};

const analysisResults = {
  create: unavailable,
  findById: unavailable,
  list: unavailable,
  update: unavailable,
  softDelete: unavailable,
};

export function createAiOpenApiDocument() {
  const app = createAiApp({
    readiness: { check: unavailable },
    prompts,
    analysisResults,
  });
  app.openAPIRegistry.registerComponent("securitySchemes", "BearerAuth", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
  });
  return app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: {
      title: "Wayline AI API",
      version: "0.1.0",
      description: "Wayline AI 提示词与分析结果管理接口。",
    },
  });
}
