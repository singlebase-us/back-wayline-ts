import { describe, expect, it } from "vitest";
import { OssClient, type OssTransport } from "./oss-client";

const internalApiKey = "test-internal-api-key";

class TestTransport implements OssTransport {
  request?: Request;

  constructor(private readonly response: () => Response) {}

  async fetch(request: Request): Promise<Response> {
    this.request = request;
    return this.response();
  }
}

describe("OssClient", () => {
  it("uploads binary content and forwards the optional compression request", async () => {
    const transport = new TestTransport(() =>
      Response.json({
        code: 0,
        message: "ok",
        data: {
          object: {
            bucket: "wayline",
            path: "avatar/5d41402abc4b2a76b9719d911017c592.jpg",
            filename: "avatar.jpg",
          },
        },
      }),
    );
    const client = new OssClient(transport, internalApiKey, "http://oss:8080");

    await expect(
      client.uploadObject({
        businessCode: "avatar",
        objectName: "5d41402abc4b2a76b9719d911017c592.jpg",
        filename: "avatar.png",
        contentType: "image/png",
        bytes: Uint8Array.of(1, 2, 3),
        compressImage: true,
        upsert: true,
      }),
    ).resolves.toMatchObject({ path: "avatar/5d41402abc4b2a76b9719d911017c592.jpg" });
    expect(transport.request?.url).toBe("http://oss:8080/api/v1/objects");
    expect(transport.request?.headers.get("X-Internal-API-Key")).toBe(internalApiKey);
    const form = await transport.request?.formData();
    expect(form?.get("business_code")).toBe("avatar");
    expect(form?.get("object_name")).toBe("5d41402abc4b2a76b9719d911017c592.jpg");
    expect(form?.get("compress_image")).toBe("true");
    expect(form?.get("upsert")).toBe("true");
    expect(form?.get("file")).toMatchObject({ name: "avatar.png", type: "image/png", size: 3 });
  });

  it("creates a deterministic upload through the internal OSS contract", async () => {
    const transport = new TestTransport(() =>
      Response.json({
        code: 0,
        message: "ok",
        data: {
          object: {
            bucket: "wayline",
            path: "avatar-user/Alice-d41d8cd98f00b204e9800998ecf8427e",
            filename: "avatar.png",
          },
          upload_url: "https://storage.example/upload",
          token: "signed-token",
          method: "PUT",
        },
      }),
    );
    const client = new OssClient(transport, internalApiKey, "http://oss:8080");

    await expect(
      client.createUpload({
        businessCode: "avatar-user",
        filename: "avatar.png",
        objectName: "Alice-d41d8cd98f00b204e9800998ecf8427e",
      }),
    ).resolves.toMatchObject({
      object: { path: "avatar-user/Alice-d41d8cd98f00b204e9800998ecf8427e" },
      uploadUrl: "https://storage.example/upload",
    });
    expect(transport.request?.url).toBe("http://oss:8080/api/v1/objects/upload-url");
    expect(transport.request?.headers.get("X-Internal-API-Key")).toBe(internalApiKey);
    await expect(transport.request?.json()).resolves.toEqual({
      business_code: "avatar-user",
      filename: "avatar.png",
      object_name: "Alice-d41d8cd98f00b204e9800998ecf8427e",
    });
  });

  it("reads metadata by OSS path", async () => {
    const transport = new TestTransport(() =>
      Response.json({
        code: 0,
        message: "ok",
        data: {
          path: "avatar-user/Alice-hash",
          size: 42,
          content_type: "image/png",
          etag: null,
          created_at: null,
          updated_at: null,
        },
      }),
    );

    await expect(
      new OssClient(transport, internalApiKey).metadata("avatar-user/Alice-hash"),
    ).resolves.toMatchObject({ path: "avatar-user/Alice-hash", contentType: "image/png" });
    expect(new URL(transport.request?.url ?? "").searchParams.get("path")).toBe(
      "avatar-user/Alice-hash",
    );
  });

  it("preserves rejected response status and business code", async () => {
    const client = new OssClient(
      new TestTransport(() =>
        Response.json({ code: 440004, message: "object not found" }, { status: 404 }),
      ),
      internalApiKey,
    );

    await expect(client.metadata("missing")).rejects.toMatchObject({
      name: "OssClientError",
      status: 404,
      code: 440004,
    });
  });

  it("rejects malformed successful responses", async () => {
    const client = new OssClient(
      new TestTransport(() => Response.json({ code: 0, message: "ok", data: {} })),
      internalApiKey,
    );

    await expect(
      client.createUpload({ businessCode: "avatar", filename: "avatar.png" }),
    ).rejects.toMatchObject({ name: "OssClientError", status: 502 });
  });
});
