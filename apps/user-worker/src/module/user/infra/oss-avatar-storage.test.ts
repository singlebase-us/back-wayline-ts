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
    const storage = createStorage(() =>
      Response.json({
        code: 0,
        message: "ok",
        data: {
          object: { bucket: "wayline", path: "avatar-user/Alice-hash", filename: "avatar.png" },
          upload_url: "https://storage.example/upload",
          token: "token",
          method: "PUT",
        },
      }),
    );

    await expect(
      storage.createUpload({
        businessCode: "avatar-user",
        filename: "avatar.png",
        objectName: "Alice-hash",
      }),
    ).resolves.toMatchObject({ uri: "avatar-user/Alice-hash" });
  });

  it("maps an OSS 404 to the User domain error", async () => {
    const storage = createStorage(() =>
      Response.json({ code: 440004, message: "object not found" }, { status: 404 }),
    );

    await expect(storage.verifyObject("avatar-user/missing")).rejects.toMatchObject({
      name: "AvatarObjectNotFoundError",
    });
  });
});

function createStorage(handler: (request: Request) => Response): OssAvatarStorage {
  return new OssAvatarStorage(new OssClient(new TestTransport(handler), "internal-api-key"));
}
