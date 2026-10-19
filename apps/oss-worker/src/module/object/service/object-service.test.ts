import { ActorType } from "@wayline/common/identity";
import { describe, expect, it } from "vitest";
import type {
  ObjectMetadata,
  ObjectStorage,
  SignedDownload,
  SignedUpload,
} from "../domain/object-storage";
import { ObjectService } from "./object-service";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const actor = { id: userId, type: ActorType.HubUser };

class TestStorage implements ObjectStorage {
  deletedPath?: string;

  async createSignedUpload(path: string): Promise<SignedUpload> {
    return { url: `https://storage.example/upload?token=signed&path=${path}`, token: "signed" };
  }

  async createSignedDownload(path: string, expiresInSeconds: number): Promise<SignedDownload> {
    return { url: `https://storage.example/download/${path}?expires=${expiresInSeconds}` };
  }

  async metadata(path: string): Promise<ObjectMetadata> {
    return {
      path,
      size: 42,
      contentType: "image/png",
      etag: "etag",
      createdAt: "2026-10-19T00:00:00.000Z",
      updatedAt: "2026-10-19T00:00:00.000Z",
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
    service: new ObjectService(
      storage,
      "wayline",
      3600,
      7200,
      () => "object-id",
      () => new Date("2026-10-19T00:00:00.000Z"),
    ),
  };
}

describe("object service", () => {
  it("creates uploads under the authenticated actor path", async () => {
    const { service } = fixture();
    await expect(
      service.createUpload(actor, { businessCode: "avatar", filename: "My Photo.png" }),
    ).resolves.toMatchObject({
      object: {
        bucket: "wayline",
        filename: "My_Photo.png",
        path: `avatar/user/${userId}/object-id-My_Photo.png`,
      },
      method: "PUT",
      token: "signed",
    });
  });

  it("clamps signed download TTL to the configured maximum", async () => {
    const { service } = fixture();
    const path = `avatar/user/${userId}/object-id-profile.png`;
    await expect(service.createDownload(actor, { path, expiresIn: 99999 })).resolves.toEqual({
      path,
      signed_url: `https://storage.example/download/${path}?expires=7200`,
      expires_at: "2026-10-19T02:00:00.000Z",
    });
  });

  it("rejects access to another actor's path", async () => {
    const { service } = fixture();
    const path = `avatar/user/${crypto.randomUUID()}/object-id-profile.png`;
    await expect(service.metadata(actor, path)).rejects.toMatchObject({
      code: 440003,
      status: 403,
    });
    await expect(service.delete(actor, path)).rejects.toMatchObject({ code: 440003, status: 403 });
  });
});
