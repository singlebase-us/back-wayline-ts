import type { TokenVerifier } from "./module/identity/domain/token-verifier";
import { createGatewayApp } from "./platform/bootstrap/app";

const unavailableVerifier: TokenVerifier = {
  async verify() {
    throw new Error("OpenAPI generation does not execute request handlers");
  },
};

export function createGatewayOpenApiDocument() {
  return createGatewayApp({ verifier: unavailableVerifier }).getOpenAPI31Document({
    openapi: "3.1.0",
    info: {
      title: "back-wayline-gateway",
      version: "0.1.0",
      description: "Wayline 的统一 HTTP 入口。业务 API 文档由各下游服务维护。",
    },
  });
}
