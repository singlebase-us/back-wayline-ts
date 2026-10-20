import { OpenAPIHono } from "@hono/zod-openapi";
import { createHealthRouter } from "@wayline/platform/health";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { errorResponse } from "@wayline/platform/http/response";
import { createObjectRouter } from "../../module/object/controller/object-router";
import type { ObjectStorage } from "../../module/object/domain/object-storage";
import type { ImageCompressor } from "../../module/object/domain/image-compressor";
import { PhotonImageCompressor } from "../../module/object/infra/photon-image-compressor";
import { SupabaseObjectStorage } from "../../module/object/infra/supabase-object-storage";
import { ObjectService } from "../../module/object/service/object-service";

export interface OssBindings {
  OSS_SUPABASE_URL: string;
  OSS_SUPABASE_SECRET_KEY: string;
  OSS_INTERNAL_API_KEY: string;
  OSS_BUCKET: string;
  OSS_OBJECT_CACHE_MAX_AGE_SECONDS?: string;
  OSS_SIGNED_URL_TTL_SECONDS: string;
  OSS_MAX_SIGNED_URL_TTL_SECONDS: string;
}

export interface OssAppConfig {
  bucket: string;
  internalApiKey: string;
  signedUrlTtlSeconds: number;
  maxSignedUrlTtlSeconds: number;
}

export interface OssRuntimeConfig extends OssAppConfig {
  objectCacheMaxAgeSeconds: number;
}

export function createOssApp(
  storage: ObjectStorage,
  config: OssAppConfig,
  imageCompressor: ImageCompressor = new PhotonImageCompressor(),
): OpenAPIHono {
  const internalApiKey = config.internalApiKey.trim();
  if (internalApiKey.length < 32) {
    throw new Error("OSS_INTERNAL_API_KEY must contain at least 32 characters");
  }
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.onError((error, c) => errorResponse(c, error));
  app.route("/", createHealthRouter());
  app.route(
    "/",
    createObjectRouter(
      new ObjectService(
        storage,
        config.bucket,
        imageCompressor,
        config.signedUrlTtlSeconds,
        config.maxSignedUrlTtlSeconds,
      ),
      internalApiKey,
    ),
  );
  return app;
}

let cached: { key: string; app: OpenAPIHono } | undefined;

export async function fetchOssWorker(
  request: Request,
  env: OssBindings,
  executionContext: ExecutionContext,
): Promise<Response> {
  const key = environmentKey(env);
  if (!cached || cached.key !== key) {
    const config = configFromBindings(env);
    cached = {
      key,
      app: createOssApp(
        new SupabaseObjectStorage(
          env.OSS_SUPABASE_URL,
          env.OSS_SUPABASE_SECRET_KEY,
          config.bucket,
          config.objectCacheMaxAgeSeconds,
        ),
        config,
      ),
    };
  }
  return await cached.app.fetch(request, env, executionContext);
}

export function configFromBindings(env: OssBindings): OssRuntimeConfig {
  const objectCacheMaxAgeSeconds =
    env.OSS_OBJECT_CACHE_MAX_AGE_SECONDS === undefined
      ? 3600
      : positiveInteger(env.OSS_OBJECT_CACHE_MAX_AGE_SECONDS, "OSS_OBJECT_CACHE_MAX_AGE_SECONDS");
  const signedUrlTtlSeconds = positiveInteger(
    env.OSS_SIGNED_URL_TTL_SECONDS,
    "OSS_SIGNED_URL_TTL_SECONDS",
  );
  const maxSignedUrlTtlSeconds = positiveInteger(
    env.OSS_MAX_SIGNED_URL_TTL_SECONDS,
    "OSS_MAX_SIGNED_URL_TTL_SECONDS",
  );
  if (signedUrlTtlSeconds > maxSignedUrlTtlSeconds) {
    throw new Error("OSS_SIGNED_URL_TTL_SECONDS must not exceed OSS_MAX_SIGNED_URL_TTL_SECONDS");
  }
  const bucket = env.OSS_BUCKET.trim();
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(bucket)) {
    throw new Error("OSS_BUCKET is invalid");
  }
  const internalApiKey = env.OSS_INTERNAL_API_KEY?.trim() ?? "";
  return {
    bucket,
    internalApiKey,
    objectCacheMaxAgeSeconds,
    signedUrlTtlSeconds,
    maxSignedUrlTtlSeconds,
  };
}

function environmentKey(env: OssBindings): string {
  return [
    env.OSS_SUPABASE_URL,
    env.OSS_SUPABASE_SECRET_KEY,
    env.OSS_INTERNAL_API_KEY,
    env.OSS_BUCKET,
    env.OSS_OBJECT_CACHE_MAX_AGE_SECONDS,
    env.OSS_SIGNED_URL_TTL_SECONDS,
    env.OSS_MAX_SIGNED_URL_TTL_SECONDS,
  ].join("\0");
}

function positiveInteger(input: string, name: string): number {
  const value = Number.parseInt(input, 10);
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new Error(`${name} must be a positive integer`);
  return value;
}
