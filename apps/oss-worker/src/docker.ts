import {
  environment,
  integerEnvironment,
  requiredEnvironment,
  startNodeServer,
} from "@wayline/node-runtime";
import { SupabaseObjectStorage } from "./module/object/infra/supabase-object-storage";
import { createOssApp } from "./platform/bootstrap/app";

const bucket = environment("OSS_BUCKET", "wayline");
const objectCacheMaxAgeSeconds = integerEnvironment("OSS_OBJECT_CACHE_MAX_AGE_SECONDS", 3600);
const app = createOssApp(
  new SupabaseObjectStorage(
    requiredEnvironment("OSS_SUPABASE_URL"),
    requiredEnvironment("OSS_SUPABASE_SECRET_KEY"),
    bucket,
    objectCacheMaxAgeSeconds,
  ),
  {
    bucket,
    internalApiKey: requiredEnvironment("OSS_INTERNAL_API_KEY"),
    signedUrlTtlSeconds: integerEnvironment("OSS_SIGNED_URL_TTL_SECONDS", 3600),
    maxSignedUrlTtlSeconds: integerEnvironment("OSS_MAX_SIGNED_URL_TTL_SECONDS", 86400),
  },
);

startNodeServer({ service: "back-wayline-oss", fetch: (request) => app.fetch(request) });
