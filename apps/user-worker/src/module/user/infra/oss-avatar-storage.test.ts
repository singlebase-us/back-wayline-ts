import { OssClient, type OssTransport } from "@wayline/common/oss-client";
import { describe, expect, it } from "vitest";
import { OssAvatarStorage } from "./oss-avatar-storage";

class TestTransport implements OssTransport {
  constructor(private readonly handler: (request: Request) => Response) {}

  async fetch(request: Request): Promise<Response> {
    return this.handler(request);
  }
}

describe("OssAvatarStorage", () => {
  it("maps the OSS object path to an avatar URI", async () => {
    let request: Request | undefined;
    const storage = createStorage((received) => {
      request = received;
      return Response.json({
        code: 0,
        message: "ok",
        data: {
          object: {
            bucket: "wayline",
            path: "avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg",
            filename: "avatar.jpg",
          },
        },
      });
    });

    await expect(
      storage.upload({
        businessCode: "avatar",
        objectName: "e9dd2797018cad79186e03e8c5aec8dc.jpg",
        filename: "avatar.png",
        contentType: "image/png",
        bytes: Uint8Array.of(1, 2, 3),
      }),
    ).resolves.toMatchObject({ uri: "avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg" });
    const form = await request?.formData();
    expect(form?.get("business_code")).toBe("avatar");
    expect(form?.get("object_name")).toBe("e9dd2797018cad79186e03e8c5aec8dc.jpg");
    expect(form?.get("compress_image")).toBe("true");
    expect(form?.get("upsert")).toBe("true");
  });

  it("maps an OSS 404 to the User domain error", async () => {
    const storage = createStorage(() =>
      Response.json(
        {
          code: 440004,
          message: "object not found",
        },
        { status: 404 },
      ),
    );

    await expect(storage.verifyObject("avatar-user/missing")).rejects.toMatchObject({
      name: "AvatarObjectNotFoundError",
    });
  });

  it("maps an OSS 400 during upload to an invalid avatar image", async () => {
    const storage = createStorage(() =>
      Response.json({ code: 440001, message: "invalid request" }, { status: 400 }),
    );

    await expect(
      storage.upload({
        businessCode: "avatar",
        objectName: "e9dd2797018cad79186e03e8c5aec8dc.jpg",
        filename: "broken.png",
        contentType: "image/png",
        bytes: Uint8Array.of(0x89, 0x50, 0x4e, 0x47),
      }),
    ).rejects.toMatchObject({ name: "InvalidAvatarImageError" });
  });
});

function createStorage(handler: (request: Request) => Response): OssAvatarStorage {
  return new OssAvatarStorage(new OssClient(new TestTransport(handler), "internal-api-key"));
}
