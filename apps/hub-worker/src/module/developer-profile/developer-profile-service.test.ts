import { describe, expect, it } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { InMemoryHubTransaction } from "../shared/infra/in-memory-hub-transaction";
import type { AvatarStorage, UploadAvatarInput } from "./domain/avatar-storage";
import { AvatarObjectNotFoundError, developerProfileErrors } from "./domain/error";
import { DeveloperProfileService } from "./service/developer-profile-service";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const adminId = "e2e77051-e1ae-4733-a88c-326823c576d9";
const fixedNow = new Date("2026-10-19T08:00:00.000Z");

class TestAvatarStorage implements AvatarStorage {
  uploadInput?: UploadAvatarInput;
  verifiedUri?: string;
  missing = false;

  async upload(input: UploadAvatarInput) {
    this.uploadInput = input;
    return { uri: `${input.businessCode}/${input.objectName}` };
  }

  async verifyObject(uri: string): Promise<void> {
    this.verifiedUri = uri;
    if (this.missing) throw new AvatarObjectNotFoundError();
  }
}

describe("developer profile service", () => {
  it("lets admins create and update without clearing omitted fields", async () => {
    const transaction = new InMemoryHubTransaction();
    const service = new DeveloperProfileService(transaction, null, () => fixedNow);
    const created = await service.create(
      { type: ActorType.AdminUser, id: adminId },
      {
        name: " Alex ",
        avatarUrl: "https://cdn.example.com/alex.png",
        bio: " Backend engineer ",
        technologyStack: " TypeScript ",
        strengths: " APIs ",
      },
      "request-1",
    );

    const updated = await service.update(
      { type: ActorType.AdminUser, id: adminId },
      created.id,
      { bio: "Platform engineer" },
      "request-2",
    );

    expect(updated).toMatchObject({
      name: "Alex",
      avatarUrl: "https://cdn.example.com/alex.png",
      bio: "Platform engineer",
      technologyStack: "TypeScript",
      strengths: "APIs",
    });
    expect(transaction.snapshot().auditEvents.map((event) => event.action)).toEqual([
      "developer_profile.created",
      "developer_profile.updated",
    ]);
    expect(transaction.snapshot().auditEvents.map((event) => event.createdAt)).toEqual([
      fixedNow,
      fixedNow,
    ]);
  });

  it("shares reads between users and admins but restricts writes to admins", async () => {
    const transaction = new InMemoryHubTransaction();
    const service = new DeveloperProfileService(transaction, null, () => fixedNow);
    const profile = await service.create(
      { type: ActorType.AdminUser, id: adminId },
      { name: "Alex" },
      "request-1",
    );

    await expect(
      service.get({ type: ActorType.HubUser, id: userId }, profile.id),
    ).resolves.toMatchObject({ name: "Alex" });
    await expect(
      service.list({ type: ActorType.AdminUser, id: adminId }, { limit: 20 }),
    ).resolves.toMatchObject({
      items: [expect.objectContaining({ name: "Alex" })],
    });
    await expect(
      service.create({ type: ActorType.HubUser, id: userId }, { name: "No" }, "request-2"),
    ).rejects.toBe(developerProfileErrors.adminRequired);
  });

  it("loads profiles in requested order while omitting duplicate and missing ids", async () => {
    const transaction = new InMemoryHubTransaction();
    const service = new DeveloperProfileService(transaction, null, () => fixedNow);
    const admin = { type: ActorType.AdminUser, id: adminId };
    const user = { type: ActorType.HubUser, id: userId };
    const first = await service.create(admin, { name: "Alice" }, "request-1");
    const second = await service.create(admin, { name: "Bob" }, "request-2");

    await expect(
      service.batchGet(user, {
        ids: [second.id, first.id, second.id, "33333333-3333-4333-8333-333333333333"],
      }),
    ).resolves.toMatchObject([{ id: second.id }, { id: first.id }]);
  });

  it("validates names, description lengths and avatar protocols", async () => {
    const service = new DeveloperProfileService(new InMemoryHubTransaction(), null, () => fixedNow);

    await expect(
      service.create({ type: ActorType.AdminUser, id: adminId }, { name: " " }, "request-1"),
    ).rejects.toBe(developerProfileErrors.invalidInput);
    await expect(
      service.create(
        { type: ActorType.AdminUser, id: adminId },
        { name: "Alex", avatarUrl: "file:///tmp/avatar.png" },
        "request-2",
      ),
    ).rejects.toBe(developerProfileErrors.invalidInput);
  });

  it("uploads and sets a verified OSS avatar without changing the profile during upload", async () => {
    const transaction = new InMemoryHubTransaction();
    const storage = new TestAvatarStorage();
    const service = new DeveloperProfileService(transaction, storage, () => fixedNow);
    const admin = { type: ActorType.AdminUser, id: adminId };
    const profile = await service.create(admin, { name: "Alex" }, "request-1");
    const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

    const upload = await service.uploadAvatar(admin, {
      filename: "avatar.png",
      contentType: "image/png",
      bytes,
    });

    expect(upload).toEqual({ uri: "avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg" });
    expect(storage.uploadInput).toEqual({
      businessCode: "avatar",
      objectName: "e9dd2797018cad79186e03e8c5aec8dc.jpg",
      filename: "avatar.png",
      contentType: "image/png",
      bytes,
    });
    await expect(service.get(admin, profile.id)).resolves.toMatchObject({ avatarUrl: null });

    await expect(
      service.setAvatar(admin, profile.id, { avatarUri: upload.uri }, "request-2"),
    ).resolves.toMatchObject({ avatarUrl: upload.uri });
    expect(storage.verifiedUri).toBe(upload.uri);
    expect(transaction.snapshot().auditEvents.at(-1)).toMatchObject({
      action: "developer_profile.updated",
      changes: { avatar_url: { from: null, to: upload.uri } },
    });
  });

  it("rejects missing avatar objects", async () => {
    const transaction = new InMemoryHubTransaction();
    const storage = new TestAvatarStorage();
    const service = new DeveloperProfileService(transaction, storage, () => fixedNow);
    const admin = { type: ActorType.AdminUser, id: adminId };
    const profile = await service.create(admin, { name: "Alex" }, "request-1");
    storage.missing = true;

    await expect(
      service.setAvatar(
        admin,
        profile.id,
        { avatarUri: "avatar/5d41402abc4b2a76b9719d911017c592.jpg" },
        "request-2",
      ),
    ).rejects.toBe(developerProfileErrors.avatarNotFound);
  });
});
