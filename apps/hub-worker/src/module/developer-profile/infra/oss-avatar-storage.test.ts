import { OssClient, type OssTransport } from "@wayline/common/oss-client";
import { describe, expect, it } from "vitest";
import { OssAvatarStorage } from "./oss-avatar-storage";

class TestTransport implements OssTransport {
  request?: Request;

  constructor(private readonly response: () => Response) {}

  async fetch(request: Request): Promise<Response> {
    this.request = request;
    return this.response();
  }
}

describe("OssAvatarStorage", () => {
  it("uploads a compressed, idempotent object with the supplied MD5 name", async () => {
    const transport = new TestTransport(() =>
      Response.json({
        code: 0,
        message: "ok",
        data: {
          object: {
            bucket: "wayline",
            path: "avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg",
            filename: "avatar.jpg",
          },
        },
      }),
    );
    const storage = new OssAvatarStorage(new OssClient(transport, "internal-api-key"));

    await expect(
      storage.upload({
        businessCode: "avatar",
        objectName: "e9dd2797018cad79186e03e8c5aec8dc.jpg",
        filename: "avatar.png",
        contentType: "image/png",
        bytes: Uint8Array.of(1, 2, 3),
      }),
    ).resolves.toEqual({ uri: "avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg" });
    const form = await transport.request?.formData();
    expect(form?.get("compress_image")).toBe("true");
    expect(form?.get("upsert")).toBe("true");
    expect(form?.get("object_name")).toBe("e9dd2797018cad79186e03e8c5aec8dc.jpg");
  });

  it("maps a missing OSS object to the developer profile domain", async () => {
    const storage = new OssAvatarStorage(
      new OssClient(
        new TestTransport(() =>
          Response.json({ code: 440004, message: "object not found" }, { status: 404 }),
        ),
        "internal-api-key",
      ),
    );

    await expect(
      storage.verifyObject("avatar/5d41402abc4b2a76b9719d911017c592.jpg"),
    ).rejects.toMatchObject({ name: "AvatarObjectNotFoundError" });
  });
});
