import { describe, expect, it } from "vitest";
import type {
  ObjectContent,
  ObjectMetadata,
  ObjectStorage,
  SignedDownload,
  SignedUpload,
} from "../../module/object/domain/object-storage";
import { configFromBindings, createOssApp, type OssBindings } from "./app";

const internalApiKey = "test-internal-api-key-at-least-32-chars";

class TestStorage implements ObjectStorage {
  deletedPath?: string;
  uploadedPath?: string;
  uploadedContent?: ObjectContent;

  async upload(path: string, content: ObjectContent): Promise<void> {
    this.uploadedPath = path;
    this.uploadedContent = content;
  }

  async createSignedUpload(): Promise<SignedUpload> {
    return { url: "https://storage.example/upload?token=signed", token: "signed" };
  }
  async createSignedDownload(): Promise<SignedDownload> {
    return { url: "https://storage.example/download?token=signed" };
  }
  async metadata(path: string): Promise<ObjectMetadata> {
    return {
      path,
      size: 42,
      contentType: "image/png",
      etag: "etag",
      createdAt: null,
      updatedAt: null,
    };
  }
  async delete(path: string): Promise<void> {
    this.deletedPath = path;
  }
}

function fixture() {
  const storage = new TestStorage();
  return {
    storage,
    app: createOssApp(storage, {
      bucket: "wayline",
      internalApiKey,
      signedUrlTtlSeconds: 3600,
      maxSignedUrlTtlSeconds: 86400,
    }),
  };
}

describe("oss worker", () => {
  it("reads the object browser cache lifetime from bindings", () => {
    const bindings = {
      OSS_SUPABASE_URL: "https://project.supabase.co",
      OSS_SUPABASE_SECRET_KEY: "sb_secret_test",
      OSS_INTERNAL_API_KEY: internalApiKey,
      OSS_BUCKET: "wayline",
      OSS_OBJECT_CACHE_MAX_AGE_SECONDS: "7200",
      OSS_SIGNED_URL_TTL_SECONDS: "3600",
      OSS_MAX_SIGNED_URL_TTL_SECONDS: "86400",
    } satisfies OssBindings;

    expect(configFromBindings(bindings).objectCacheMaxAgeSeconds).toBe(7200);
  });

  it("defaults the object browser cache lifetime for existing deployments", () => {
    const bindings = {
      OSS_SUPABASE_URL: "https://project.supabase.co",
      OSS_SUPABASE_SECRET_KEY: "sb_secret_test",
      OSS_INTERNAL_API_KEY: internalApiKey,
      OSS_BUCKET: "wayline",
      OSS_SIGNED_URL_TTL_SECONDS: "3600",
      OSS_MAX_SIGNED_URL_TTL_SECONDS: "86400",
    } satisfies OssBindings;

    expect(configFromBindings(bindings).objectCacheMaxAgeSeconds).toBe(3600);
  });

  it("reports health without accessing Supabase", async () => {
    const response = await fixture().app.request("http://oss/readyz");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ code: 0, message: "ok", data: { status: "ok" } });
  });

  it("rejects missing or incorrect internal API keys for uploads", async () => {
    const request = (headers: Record<string, string> = {}) =>
      fixture().app.request("http://oss/api/v1/objects/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ business_code: "avatar", filename: "avatar.png" }),
      });
    const missing = await request();
    const incorrect = await request({ "X-Internal-API-Key": "incorrect" });

    expect(missing.status).toBe(401);
    expect(incorrect.status).toBe(401);
    expect(await missing.json()).toEqual({ code: 440002, message: "invalid internal API key" });
  });

  it("creates a signed upload for an internal service", async () => {
    const response = await fixture().app.request("http://oss/api/v1/objects/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Internal-API-Key": internalApiKey },
      body: JSON.stringify({ business_code: "avatar", filename: "avatar.png" }),
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      code: 0,
      data: {
        object: { bucket: "wayline", filename: "avatar.png" },
        upload_url: "https://storage.example/upload?token=signed",
        token: "signed",
        method: "PUT",
      },
    });
  });

  it("accepts a multipart binary upload from an internal service", async () => {
    const { app, storage } = fixture();
    const form = new FormData();
    form.set("business_code", "avatar-user");
    form.set("file", new File([Uint8Array.of(1, 2, 3)], "avatar.png", { type: "image/png" }));

    const response = await app.request("http://oss/api/v1/objects", {
      method: "POST",
      headers: { "X-Internal-API-Key": internalApiKey },
      body: form,
    });

    expect(response.status).toBe(201);
    const body = await response.json<{
      data: { object: { bucket: string; filename: string; path: string } };
    }>();
    expect(body).toMatchObject({
      data: {
        object: {
          bucket: "wayline",
          filename: "avatar.png",
        },
      },
    });
    expect(body.data.object.path).toMatch(/^avatar-user\/.+-avatar\.png$/);
    expect(storage.uploadedPath).toMatch(/^avatar-user\/.+-avatar\.png$/);
  });

  it("accepts an explicit object name and upsert policy for a multipart upload", async () => {
    const { app, storage } = fixture();
    const form = new FormData();
    form.set("business_code", "avatar");
    form.set("object_name", "e9dd2797018cad79186e03e8c5aec8dc.jpg");
    form.set("upsert", "true");
    form.set("file", new File([Uint8Array.of(1, 2, 3)], "avatar.jpg", { type: "image/jpeg" }));

    const response = await app.request("http://oss/api/v1/objects", {
      method: "POST",
      headers: { "X-Internal-API-Key": internalApiKey },
      body: form,
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      data: { object: { path: "avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg" } },
    });
    expect(storage.uploadedContent?.upsert).toBe(true);
  });

  it("preserves an internal service supplied object name", async () => {
    const objectName = "Alice-d41d8cd98f00b204e9800998ecf8427e";
    const response = await fixture().app.request("http://oss/api/v1/objects/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Internal-API-Key": internalApiKey },
      body: JSON.stringify({
        business_code: "avatar-user",
        filename: "avatar.png",
        object_name: objectName,
      }),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      data: { object: { path: `avatar-user/${objectName}` } },
    });
  });

  it("creates signed downloads without identity or API key headers", async () => {
    const response = await fixture().app.request("http://oss/api/v1/objects/download-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "avatar/object-id-avatar.png" }),
    });
    expect(response.status).toBe(200);
  });

  it("reads metadata without identity or API key headers", async () => {
    const response = await fixture().app.request(
      "http://oss/api/v1/objects/metadata?path=avatar%2Fobject-id-avatar.png",
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { path: "avatar/object-id-avatar.png", content_type: "image/png" },
    });
  });

  it("redirects an object path without authentication", async () => {
    const path = "avatar/object-id-avatar.png";
    const response = await fixture().app.request(`http://oss/api/v1/objects/content/${path}`);

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://storage.example/download?token=signed");
  });

  it("requires the internal API key for deletes", async () => {
    const path = "avatar/object-id-avatar.png";
    const { app, storage } = fixture();
    const rejected = await app.request("http://oss/api/v1/objects", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    });
    const accepted = await app.request("http://oss/api/v1/objects", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", "X-Internal-API-Key": internalApiKey },
      body: JSON.stringify({ path }),
    });

    expect(rejected.status).toBe(401);
    expect(accepted.status).toBe(200);
    expect(storage.deletedPath).toBe(path);
  });
});
