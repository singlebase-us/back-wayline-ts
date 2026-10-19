import { ActorType } from "@wayline/common/identity";
import { describe, expect, it } from "vitest";
import type {
  ObjectMetadata,
  ObjectStorage,
  SignedDownload,
  SignedUpload,
} from "../../module/object/domain/object-storage";
import { createOssApp } from "./app";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";

class TestStorage implements ObjectStorage {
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
  async delete(): Promise<void> {}
}

function app() {
  return createOssApp(new TestStorage(), {
    bucket: "wayline",
    signedUrlTtlSeconds: 3600,
    maxSignedUrlTtlSeconds: 86400,
  });
}

describe("oss worker", () => {
  it("reports health without accessing Supabase", async () => {
    const response = await app().request("http://oss/readyz");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ code: 0, message: "ok", data: { status: "ok" } });
  });

  it("requires Gateway identity headers", async () => {
    const response = await app().request("http://oss/api/v1/objects/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ business_code: "avatar", filename: "avatar.png" }),
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ code: 440002, message: "authentication required" });
  });

  it("rejects invalid or conflicting Gateway identity headers", async () => {
    const request = (headers: Record<string, string>) =>
      app().request("http://oss/api/v1/objects/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ business_code: "avatar", filename: "avatar.png" }),
      });
    const invalidId = await request({ "X-User-ID": "not-a-uuid" });
    const conflicting = await request({ "X-User-ID": userId, "X-Admin-ID": userId });

    expect(invalidId.status).toBe(401);
    expect(conflicting.status).toBe(403);
    expect(await invalidId.json()).toEqual({ code: 440002, message: "authentication required" });
    expect(await conflicting.json()).toEqual({ code: 440003, message: "forbidden" });
  });

  it("creates a signed upload for an authenticated user", async () => {
    const response = await app().request("http://oss/api/v1/objects/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User-ID": userId },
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

  it("does not trust forged paths from another user", async () => {
    const response = await app().request("http://oss/api/v1/objects/download-url", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User-ID": userId },
      body: JSON.stringify({
        path: `avatar/${ActorType.HubUser}/${crypto.randomUUID()}/object-id-avatar.png`,
      }),
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: 440003, message: "forbidden" });
  });

  it("redirects an owned object path to its signed download URL", async () => {
    const path = `avatar/${ActorType.HubUser}/${userId}/object-id-avatar.png`;
    const response = await app().request(`http://oss/api/v1/objects/content/${path}`, {
      headers: { "X-User-ID": userId },
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://storage.example/download?token=signed");
  });
});
