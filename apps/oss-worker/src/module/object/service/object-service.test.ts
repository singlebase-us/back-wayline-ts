import { describe, expect, it } from "vitest";
import type {
  ObjectContent,
  ObjectMetadata,
  ObjectStorage,
  SignedDownload,
  SignedUpload,
} from "../domain/object-storage";
import { ObjectService } from "./object-service";

class TestStorage implements ObjectStorage {
  deletedPath?: string;
  uploaded?: { path: string } & ObjectContent;

  async upload(path: string, content: ObjectContent): Promise<void> {
    this.uploaded = { path, ...content };
  }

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
      {
        async compress(image) {
          return { ...image, filename: "compressed.jpg", contentType: "image/jpeg" };
        },
      },
      3600,
      7200,
      () => "object-id",
      () => new Date("2026-10-19T00:00:00.000Z"),
    ),
  };
}

describe("object service", () => {
  it("compresses an uploaded image before choosing its generated object path", async () => {
    const { service, storage } = fixture();
    const bytes = Uint8Array.of(1, 2, 3);

    await expect(
      service.uploadObject({
        businessCode: "avatar-user",
        compressImage: true,
        filename: "avatar.png",
        contentType: "image/png",
        bytes,
      }),
    ).resolves.toEqual({
      object: {
        bucket: "wayline",
        filename: "compressed.jpg",
        path: "avatar-user/object-id-compressed.jpg",
      },
    });
    expect(storage.uploaded).toEqual({
      path: "avatar-user/object-id-compressed.jpg",
      bytes,
      contentType: "image/jpeg",
    });
  });

  it("preserves an explicit object name and upsert policy for direct uploads", async () => {
    const { service, storage } = fixture();
    const bytes = Uint8Array.of(1, 2, 3);

    await expect(
      service.uploadObject({
        businessCode: "avatar",
        objectName: "e9dd2797018cad79186e03e8c5aec8dc.jpg",
        compressImage: true,
        upsert: true,
        filename: "avatar.png",
        contentType: "image/png",
        bytes,
      }),
    ).resolves.toMatchObject({
      object: { path: "avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg" },
    });
    expect(storage.uploaded).toEqual({
      path: "avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg",
      bytes,
      contentType: "image/jpeg",
      upsert: true,
    });
  });

  it("creates uploads under a business path without identity coupling", async () => {
    const { service } = fixture();
    await expect(
      service.createUpload({ businessCode: "avatar", filename: "My Photo.png" }),
    ).resolves.toMatchObject({
      object: {
        bucket: "wayline",
        filename: "My_Photo.png",
        path: "avatar/object-id-My_Photo.png",
      },
      method: "PUT",
      token: "signed",
    });
  });

  it("uses an explicit object name without adding an object ID", async () => {
    const { service } = fixture();
    await expect(
      service.createUpload({
        businessCode: "avatar-user",
        filename: "头像.png",
        objectName: "Alice-d41d8cd98f00b204e9800998ecf8427e",
      }),
    ).resolves.toMatchObject({
      object: {
        path: "avatar-user/Alice-d41d8cd98f00b204e9800998ecf8427e",
      },
    });
  });

  it("clamps signed download TTL to the configured maximum", async () => {
    const { service } = fixture();
    const path = "avatar/object-id-profile.png";
    await expect(service.createDownload({ path, expiresIn: 99999 })).resolves.toEqual({
      path,
      signed_url: `https://storage.example/download/${path}?expires=7200`,
      expires_at: "2026-10-19T02:00:00.000Z",
    });
  });

  it("reads and deletes paths without interpreting business ownership", async () => {
    const { service, storage } = fixture();
    const path = "task/object-id-attachment.pdf";
    await expect(service.metadata(path)).resolves.toMatchObject({ path });
    await expect(service.delete(path)).resolves.toBeUndefined();
    expect(storage.deletedPath).toBe(path);
  });
});
