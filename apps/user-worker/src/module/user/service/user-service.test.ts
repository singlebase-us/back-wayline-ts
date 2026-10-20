import { describe, expect, it } from "vitest";
import type { AvatarStorage, UploadAvatarInput } from "../domain/avatar-storage";
import { AvatarObjectNotFoundError } from "../domain/error";
import type { PasswordHasher } from "../domain/password-hasher";
import type { PasswordValidator } from "../domain/password-validator";
import type { OAuthIdentity } from "../domain/oauth";
import type { UserRepository } from "../domain/repository";
import type { HubUserPatch } from "../domain/repository";
import type { ContactInfo, User } from "../domain/user";
import { UserService } from "./user-service";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";

class TestAvatarStorage implements AvatarStorage {
  uploadInput?: UploadAvatarInput;
  missing = false;

  async upload(input: UploadAvatarInput) {
    this.uploadInput = input;
    return { uri: `${input.businessCode}/${input.objectName}` };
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
  async listHubUsers(): Promise<User[]> {
    return this.user.isDeleted ? [] : [this.user];
  }
  async listAdminUsers(): Promise<User[]> {
    return [];
  }
  async resolveHubUserByOAuthIdentity(_identity: OAuthIdentity, newUser: User): Promise<User> {
    this.user = newUser;
    return newUser;
  }
  async updateHubUser(id: string, patch: HubUserPatch, at: Date): Promise<User | null> {
    if (this.user.id !== id || this.user.isDeleted) return null;
    this.user = { ...this.user, ...patch, updatedAt: at };
    return this.user;
  }
  async updateAdminUser(): Promise<User | null> {
    return null;
  }
  async softDeleteHubUser(id: string, at: Date) {
    if (this.user.id !== id) return null;
    const changed = !this.user.isDeleted;
    this.user = { ...this.user, isDeleted: true, updatedAt: at };
    return { user: this.user, changed };
  }
  async softDeleteAdminUser() {
    return null;
  }
  async updateHubUserAvatar(id: string, avatarUri: string, at: Date): Promise<User | null> {
    if (this.user.id !== id) return null;
    this.user = { ...this.user, avatarUri, updatedAt: at };
    return this.user;
  }
  async updateHubUserContactInfo(
    id: string,
    contactInfo: ContactInfo,
    at: Date,
  ): Promise<User | null> {
    if (this.user.id !== id) return null;
    this.user = { ...this.user, contactInfo, updatedAt: at };
    return this.user;
  }
  async recordLogin(): Promise<void> {}
  async revokeRefreshToken(): Promise<void> {}
  async isRefreshTokenRevoked(): Promise<boolean> {
    return false;
  }
}

async function fixture() {
  const storage = new TestAvatarStorage();
  const now = new Date("2026-10-19T10:00:00.000Z");
  const user: User = {
    id: userId,
    username: "Alice",
    email: "alice@example.com",
    avatarUri: null,
    contactInfo: {},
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
    service: new UserService(
      repository,
      hasher,
      passwordValidator,
      null,
      storage,
      undefined,
      () => now,
    ),
  };
}

describe("UserService avatar use cases", () => {
  it("uploads a validated image into the shared avatar directory using its MD5", async () => {
    const { service, storage } = await fixture();
    const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

    await expect(
      service.uploadAvatar(userId, { filename: "avatar.png", contentType: "image/png", bytes }),
    ).resolves.toEqual({ uri: "avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg" });
    expect(storage.uploadInput).toEqual({
      businessCode: "avatar",
      objectName: "e9dd2797018cad79186e03e8c5aec8dc.jpg",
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
    const uri = "avatar/5d41402abc4b2a76b9719d911017c592.jpg";

    await expect(service.setAvatar(userId, { avatarUri: uri })).resolves.toMatchObject({
      avatarUri: uri,
    });
    await expect(repository.findHubUserById(userId)).resolves.toMatchObject({ avatarUri: uri });
  });

  it("rejects a malformed avatar path and a missing object", async () => {
    const { service, storage } = await fixture();
    await expect(
      service.setAvatar(userId, {
        avatarUri: "avatar/not-an-md5.jpg",
      }),
    ).rejects.toMatchObject({ code: 410001 });

    storage.missing = true;
    await expect(
      service.setAvatar(userId, { avatarUri: "avatar/5d41402abc4b2a76b9719d911017c592.jpg" }),
    ).rejects.toMatchObject({ code: 410007 });
  });
});

describe("UserService contact info use cases", () => {
  it("replaces the complete contact info object", async () => {
    const { repository, service } = await fixture();

    await expect(
      service.setContactInfo(userId, {
        contactInfo: { whatsapp: "+8613800138000", telegram: "@alice" },
      }),
    ).resolves.toMatchObject({
      contactInfo: { whatsapp: "+8613800138000", telegram: "@alice" },
    });
    await expect(
      service.setContactInfo(userId, { contactInfo: { phone: "+14155552671" } }),
    ).resolves.toMatchObject({ contactInfo: { phone: "+14155552671" } });
    await expect(repository.findHubUserById(userId)).resolves.toMatchObject({
      contactInfo: { phone: "+14155552671" },
    });
  });
});
