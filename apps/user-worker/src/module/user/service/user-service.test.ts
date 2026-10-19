import { describe, expect, it } from "vitest";
import type { AvatarStorage, UploadAvatarInput } from "../domain/avatar-storage";
import { AvatarObjectNotFoundError } from "../domain/error";
import type { PasswordHasher } from "../domain/password-hasher";
import type { PasswordValidator } from "../domain/password-validator";
import type { UserRepository } from "../domain/repository";
import type { User } from "../domain/user";
import { UserService } from "./user-service";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";

class TestAvatarStorage implements AvatarStorage {
  uploadInput?: UploadAvatarInput;
  missing = false;

  async upload(input: UploadAvatarInput) {
    this.uploadInput = input;
    return { uri: `${input.businessCode}/object-id-avatar_preview.jpg` };
  }

  async verifyObject(): Promise<void> {
    if (this.missing) throw new AvatarObjectNotFoundError();
  }
}

const hasher: PasswordHasher = {
  hash: async (password) => password,
  compare: async (hash, password) => hash === password,
};
const passwordValidator: PasswordValidator = { isValid: () => true };

class TestUserRepository implements UserRepository {
  constructor(private user: User) {}

  async createHubUser(user: User): Promise<void> {
    this.user = user;
  }
  async createAdminUser(): Promise<void> {}
  async findHubUserById(id: string): Promise<User | null> {
    return this.user.id === id ? this.user : null;
  }
  async findHubUserByEmail(email: string): Promise<User | null> {
    return this.user.email === email ? this.user : null;
  }
  async findAdminUserById(): Promise<User | null> {
    return null;
  }
  async findAdminUserByEmail(): Promise<User | null> {
    return null;
  }
  async updateHubUserAvatar(id: string, avatarUri: string, at: Date): Promise<User | null> {
    if (this.user.id !== id) return null;
    this.user = { ...this.user, avatarUri, updatedAt: at };
    return this.user;
  }
  async recordLogin(): Promise<void> {}
}

async function fixture() {
  const storage = new TestAvatarStorage();
  const now = new Date("2026-10-19T10:00:00.000Z");
  const user: User = {
    id: userId,
    username: "Alice",
    email: "alice@example.com",
    avatarUri: null,
    passwordHash: "hash",
    status: "active",
    isDeleted: false,
    lastLoginAt: null,
    lastLoginIp: null,
    createdAt: now,
    updatedAt: now,
  };
  const repository = new TestUserRepository(user);
  return {
    repository,
    storage,
    service: new UserService(repository, hasher, passwordValidator, null, storage, () => now),
  };
}

describe("UserService avatar use cases", () => {
  it("uploads a validated image into the user's isolated OSS path", async () => {
    const { service, storage } = await fixture();
    const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

    await expect(
      service.uploadAvatar(userId, { filename: "avatar.png", contentType: "image/png", bytes }),
    ).resolves.toEqual({ uri: `avatar-${userId}/object-id-avatar_preview.jpg` });
    expect(storage.uploadInput).toEqual({
      businessCode: `avatar-${userId}`,
      filename: "avatar.png",
      contentType: "image/png",
      bytes,
    });
  });

  it("rejects content whose declared image type does not match its bytes", async () => {
    const { service } = await fixture();
    await expect(
      service.uploadAvatar(userId, {
        filename: "avatar.png",
        contentType: "image/png",
        bytes: Uint8Array.of(0xff, 0xd8, 0xff),
      }),
    ).rejects.toMatchObject({ code: 410001 });
  });

  it("stores only a verified OSS path", async () => {
    const { repository, service } = await fixture();
    const uri = `avatar-${userId}/Alice-2e54144ba487ae25d03a3caba233da71`;

    await expect(service.setAvatar(userId, { avatarUri: uri })).resolves.toMatchObject({
      avatarUri: uri,
    });
    await expect(repository.findHubUserById(userId)).resolves.toMatchObject({ avatarUri: uri });
  });

  it("rejects another user's path and a missing object", async () => {
    const { service, storage } = await fixture();
    await expect(
      service.setAvatar(userId, {
        avatarUri: "avatar-11111111-1111-4111-8111-111111111111/Alice-hash",
      }),
    ).rejects.toMatchObject({ code: 410001 });

    storage.missing = true;
    await expect(
      service.setAvatar(userId, { avatarUri: `avatar-${userId}/Alice-missing` }),
    ).rejects.toMatchObject({ code: 410007 });
  });
});
