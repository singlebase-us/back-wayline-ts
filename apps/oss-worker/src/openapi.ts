import type { ObjectStorage } from "./module/object/domain/object-storage";
import { createOssApp } from "./platform/bootstrap/app";

const unavailableStorage: ObjectStorage = {
  upload: unavailable,
  createSignedUpload: unavailable,
  createSignedDownload: unavailable,
  metadata: unavailable,
  delete: unavailable,
};

export function createOssOpenApiDocument() {
  const app = createOssApp(unavailableStorage, {
    bucket: "wayline",
    internalApiKey: "openapi-generation-internal-key-000",
    signedUrlTtlSeconds: 3600,
    maxSignedUrlTtlSeconds: 86400,
  });
  app.openAPIRegistry.registerComponent("securitySchemes", "InternalApiKey", {
    type: "apiKey",
    in: "header",
    name: "X-Internal-API-Key",
  });
  return app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: {
      title: "Wayline OSS API",
      version: "0.1.0",
      description: "Wayline 对 Supabase Storage 的对象存储服务。",
    },
  });
}

function unavailable(): never {
  throw new Error("OpenAPI generation does not execute request handlers");
}
