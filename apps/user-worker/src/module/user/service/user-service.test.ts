/* eslint-disable @typescript-eslint/unbound-method -- service ports are Vitest mocks */
import { mockPort } from "@wayline/testing";
import { describe, expect, it, vi } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { hubUserProfileLookupLimit } from "../app/dto";
import type { AvatarStorage, UploadAvatarInput } from "../domain/avatar-storage";
import type { AuthTokenProvider } from "../domain/auth-token-provider";
import { AvatarObjectNotFoundError, userErrors } from "../domain/error";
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
  let current = user;
  const repository = mockPort<UserRepository>({
    findHubUserById: async (id) => (current.id === id ? current : null),
    updateHubUserAvatar: async (id, avatarUri, at) => {
      if (current.id !== id) return null;
      current = { ...current, avatarUri, updatedAt: at };
      return current;
    },
    updateHubUserContactInfo: async (id, contactInfo, at) => {
      if (current.id !== id) return null;
      current = { ...current, contactInfo, updatedAt: at };
      return current;
    },
    updateHubUser: async (id, patch, at) => {
      if (current.id !== id) return null;
      current = { ...current, ...patch, updatedAt: at };
      return current;
    },
  });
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

describe("UserService current profile use cases", () => {
  it("updates only the active Hub user's normalized username", async () => {
    const { repository, service } = await fixture();

    await expect(
      service.updateCurrentHubUser(userId, { username: " Alice Chen " }),
    ).resolves.toMatchObject({
      id: userId,
      username: "Alice Chen",
      email: "alice@example.com",
    });
    await expect(repository.findHubUserById(userId)).resolves.toMatchObject({
      username: "Alice Chen",
    });
    await expect(service.updateCurrentHubUser(userId, { username: "   " })).rejects.toMatchObject({
      code: 410001,
    });
  });

  it("revokes only the authenticated Hub user's refresh token", async () => {
    const expiresAt = new Date("2026-11-19T10:00:00.000Z");
    const revokeRefreshToken = vi.fn<UserRepository["revokeRefreshToken"]>();
    const repository = mockPort<UserRepository>({ revokeRefreshToken });
    const tokens = mockPort<AuthTokenProvider>({
      verifyRefresh: async () => ({
        subject: userId,
        actorType: ActorType.HubUser,
        tokenId: "refresh-token-id",
        issuedAt: new Date("2026-10-18T10:00:00.000Z"),
        expiresAt,
      }),
    });
    const service = new UserService(
      repository,
      hasher,
      passwordValidator,
      tokens,
      null,
      undefined,
      () => new Date("2026-10-19T10:00:00.000Z"),
    );

    await service.logoutHubUser(userId, { refreshToken: "refresh-token" });
    expect(revokeRefreshToken).toHaveBeenCalledWith({
      tokenId: "refresh-token-id",
      actorType: ActorType.HubUser,
      actorId: userId,
      expiresAt,
      revokedAt: new Date("2026-10-19T10:00:00.000Z"),
    });

    await expect(
      service.logoutAdminUser(userId, { refreshToken: "refresh-token" }),
    ).rejects.toMatchObject({ code: 410009 });
  });
});

describe("UserService internal profile lookup", () => {
  it("sends one de-duplicated batch and refuses empty or oversized requests", async () => {
    const { service, repository } = await fixture();
    const collaboratorId = "4a884748-8f72-4d84-956d-c792604a118a";
    const find = vi.fn<UserRepository["findHubUsersByIds"]>();
    find.mockResolvedValue([{ id: userId, username: "Alice", avatarUri: null }]);
    repository.findHubUsersByIds = find;

    await expect(service.lookupHubUserProfiles([userId, userId, collaboratorId])).resolves.toEqual([
      { id: userId, username: "Alice", avatarUri: null },
    ]);
    expect(find).toHaveBeenCalledWith([userId, collaboratorId]);

    await expect(service.lookupHubUserProfiles([])).rejects.toBe(userErrors.invalidInput);
    await expect(
      service.lookupHubUserProfiles(
        Array.from({ length: hubUserProfileLookupLimit + 1 }, (_, index) => `${index}`),
      ),
    ).rejects.toBe(userErrors.invalidInput);
  });
});

describe("UserService session watermark", () => {
  it("rejects tokens at or before the watermark and permits newer tokens", async () => {
    const { repository } = await fixture();
    const at = new Date("2026-10-25T08:00:00Z");
    repository.findSessionRevokedAt = vi.fn(async () => at);
    repository.isRefreshTokenRevoked = vi.fn(async () => false);
    const tokens = mockPort<AuthTokenProvider>({
      issueAccess: async () => ({ token: "access", expiresIn: 900 }),
    });
    const service = new UserService(repository, hasher, passwordValidator, tokens);
    for (const offset of [-1, 0, 1]) {
      tokens.verifyRefresh = vi.fn(async () => ({
        subject: userId,
        actorType: ActorType.HubUser,
        tokenId: "jti",
        expiresAt: new Date(at.getTime() + 3600000),
        issuedAt: new Date(at.getTime() + offset * 1000),
      }));
      const result = service.refreshHubUserToken({ refreshToken: "refresh" });
      if (offset <= 0) await expect(result).rejects.toBe(userErrors.invalidRefreshToken);
      else await expect(result).resolves.toEqual({ accessToken: "access", accessExpiresIn: 900 });
    }
  });

  it("passes the watermark to new login token issuance", async () => {
    const { repository } = await fixture();
    const user = await repository.findHubUserById(userId);
    repository.findHubUserByEmail = vi.fn(async () => user);
    const at = new Date("2026-10-25T08:00:00.500Z");
    repository.findSessionRevokedAt = vi.fn(async () => at);
    const tokens = mockPort<AuthTokenProvider>({
      issueAccess: async () => ({ token: "access", expiresIn: 900 }),
      issueRefresh: vi.fn(async () => ({ token: "refresh", expiresIn: 2592000 })),
    });
    const service = new UserService(repository, hasher, passwordValidator, tokens);
    await service.loginHubUser({ email: "alice@example.com", password: "hash" }, "");
    expect(tokens.issueRefresh).toHaveBeenCalledWith(userId, ActorType.HubUser, at);
  });
});

describe("UserService registration invite codes", () => {
  const request = {
    username: "Bob",
    email: "bob@example.com",
    password: "password123",
    inviteCode: undefined,
  };

  function registrationService(codes: string[]) {
    const repository = mockPort<UserRepository>({
      createHubUser: vi.fn(async () => undefined),
      findSessionRevokedAt: async () => null,
      recordLogin: async () => undefined,
    });
    const tokens = mockPort<AuthTokenProvider>({
      issueAccess: async () => ({ token: "access", expiresIn: 900 }),
      issueRefresh: async () => ({ token: "refresh", expiresIn: 2592000 }),
    });
    const service = new UserService(
      repository,
      hasher,
      passwordValidator,
      tokens,
      null,
      undefined,
      undefined,
      new Set(codes),
    );
    return { repository, service };
  }

  it("rejects a missing or unknown invite code before creating the user", async () => {
    const { repository, service } = registrationService(["alpha", "beta"]);
    await expect(service.registerHubUser(request, "")).rejects.toBe(userErrors.invalidInviteCode);
    await expect(service.registerHubUser({ ...request, inviteCode: "gamma" }, "")).rejects.toBe(
      userErrors.invalidInviteCode,
    );
    expect(repository.createHubUser).not.toHaveBeenCalled();
  });

  it("accepts any configured invite code, and any request when none is configured", async () => {
    const gated = registrationService(["alpha", "beta"]);
    await gated.service.registerHubUser({ ...request, inviteCode: " beta " }, "");
    expect(gated.repository.createHubUser).toHaveBeenCalledOnce();

    const open = registrationService([]);
    await open.service.registerHubUser(request, "");
    expect(open.repository.createHubUser).toHaveBeenCalledOnce();
  });
});
