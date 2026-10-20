import { createAiApp } from "./platform/bootstrap/app";

export function createAiOpenApiDocument() {
  return createAiApp({ readiness: { check: async () => undefined } }).getOpenAPI31Document({
    openapi: "3.1.0",
    info: {
      title: "Wayline AI API",
      version: "0.1.0",
      description: "Wayline AI 服务接口。",
    },
  });
}
