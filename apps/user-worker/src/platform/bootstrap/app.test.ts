import { ActorType } from "@wayline/common/identity";
import { describe, expect, it } from "vitest";
import { authResponseSchema, type JwksProvider } from "../../module/user/app/dto";
import type { AvatarStorage, UploadAvatarInput } from "../../module/user/domain/avatar-storage";
import { AvatarObjectNotFoundError } from "../../module/user/domain/error";
import {
  OAuthCredentialRejectedError,
  type OAuthProviders,
  oauthProvider,
} from "../../module/user/domain/oauth";
import type { PasswordHasher } from "../../module/user/domain/password-hasher";
import type {
  AuthTokenProvider,
  RefreshTokenPrincipal,
} from "../../module/user/domain/auth-token-provider";
import type { User } from "../../module/user/domain/user";
import { InMemoryUserRepository } from "../../module/user/infra/in-memory-user-repository";
import { PasswordValidator } from "../../module/user/infra/password-validator";
import { UserService } from "../../module/user/service/user-service";
import { createUserApp } from "./app";

const knownId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";

class TestHasher implements PasswordHasher {
  async hash(password: string): Promise<string> {
    return `hashed:${password}`;
  }
  async compare(passwordHash: string, password: string): Promise<boolean> {
    return passwordHash === `hashed:${password}`;
  }
}

class TestTokens implements AuthTokenProvider, JwksProvider {
  lastActor?: ActorType;

  async issueAccess(subject: string, actorType: ActorType) {
    this.lastActor = actorType;
    return { token: `access:${actorType}:${subject}`, expiresIn: 900 };
  }

  async issueRefresh(subject: string, actorType: ActorType) {
    this.lastActor = actorType;
    return {
      token: `refresh:${actorType}:${subject}`,
      expiresIn: actorType === ActorType.AdminUser ? 604_800 : 2_592_000,
    };
  }

  async verifyRefresh(token: string): Promise<RefreshTokenPrincipal | null> {
    const [tokenType, actorType, subject] = token.split(":");
    if (
      tokenType !== "refresh" ||
      !subject ||
      (actorType !== ActorType.HubUser && actorType !== ActorType.AdminUser)
    ) {
      return null;
    }
    return {
      subject,
      actorType,
      tokenId: `test-refresh-token:${actorType}:${subject}`,
      expiresAt: new Date(Date.now() + 604_800_000),
    };
  }

  async jwks() {
    return { keys: [{ kty: "RSA", kid: "test" }] };
  }
}

class TestAvatarStorage implements AvatarStorage {
  missing = false;

  async upload(input: UploadAvatarInput) {
    return { uri: `${input.businessCode}/${input.objectName}` };
  }

  async verifyObject(): Promise<void> {
    if (this.missing) throw new AvatarObjectNotFoundError();
  }
}

function fixture() {
  const repository = new InMemoryUserRepository();
  const tokens = new TestTokens();
  const avatarStorage = new TestAvatarStorage();
  const oauthProviders: OAuthProviders = {
    google: {
      async authenticate(credential) {
        if (credential !== "valid-google-credential") {
          throw new OAuthCredentialRejectedError();
        }
        return {
          provider: oauthProvider.google,
          subject: "google-subject-123",
          email: " Alice@Example.COM ",
          emailVerified: true,
          username: "Google Alice",
        };
      },
    },
    github: {
      async authenticate(code, codeVerifier) {
        if (code !== "valid-github-code" || codeVerifier !== "v".repeat(43)) {
          throw new OAuthCredentialRejectedError();
        }
        return {
          provider: oauthProvider.github,
          subject: "987654",
          email: "alice@example.com",
          emailVerified: true,
          username: "octo-alice",
        };
      },
    },
  };
  const service = new UserService(
    repository,
    new TestHasher(),
    new PasswordValidator(),
    tokens,
    avatarStorage,
    oauthProviders,
  );
  return {
    repository,
    tokens,
    avatarStorage,
    service,
    app: createUserApp({
      repository,
      hasher: new TestHasher(),
      tokens,
      readiness: { check: async () => undefined },
      avatarStorage,
      oauthProviders,
    }),
  };
}

describe("user worker", () => {
  it("uses the user API namespace instead of the legacy hub namespace", async () => {
    const { app } = fixture();
    const legacyRegister = await app.request("http://user/api/v1/hub/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Alice",
        email: "alice@example.com",
        password: "password123",
      }),
    });
    const legacyLogin = await app.request("http://user/api/v1/hub/login", { method: "POST" });
    const legacyMe = await app.request("http://user/api/v1/hub/me");

    expect(legacyRegister.status).toBe(404);
    expect(legacyLogin.status).toBe(404);
    expect(legacyMe.status).toBe(404);
  });

  it("registers, normalizes and logs in a Hub user", async () => {
    const { app, repository, tokens } = fixture();
    const response = await app.request("http://user/api/v1/user/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.8" },
      body: JSON.stringify({
        username: " Alice ",
        email: " Alice@Example.COM ",
        password: "password123",
      }),
    });
    expect(response.status).toBe(201);
    const responseBody: unknown = await response.json();
    expect(responseBody).toMatchObject({
      code: 0,
      data: {
        token_type: "Bearer",
        expires_in: 900,
        refresh_expires_in: 2_592_000,
        user: { username: "Alice", email: "alice@example.com" },
      },
    });
    if (!isRecord(responseBody)) throw new Error("expected an object response");
    const authentication = authResponseSchema.parse(responseBody.data);
    expect(authentication.access_token).not.toBe("");
    expect(authentication.refresh_token).not.toBe("");
    expect(tokens.lastActor).toBe(ActorType.HubUser);
    await expect(repository.findHubUserByEmail("alice@example.com")).resolves.toMatchObject({
      lastLoginIp: "203.0.113.8",
    });
  });

  it("creates and returns a passwordless Hub user from a verified Google identity", async () => {
    const { app, repository } = fixture();
    const response = await app.request("http://user/api/v1/user/oauth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.9" },
      body: JSON.stringify({ credential: "valid-google-credential" }),
    });

    expect(response.status).toBe(200);
    const responseBody: unknown = await response.json();
    expect(responseBody).toMatchObject({
      code: 0,
      data: {
        user: { username: "Google Alice", email: "alice@example.com" },
      },
    });
    if (!isRecord(responseBody)) throw new Error("expected an object response");
    const authentication = authResponseSchema.parse(responseBody.data);
    expect(authentication.access_token).not.toBe("");
    expect(authentication.refresh_token).not.toBe("");
    await expect(repository.findHubUserByEmail("alice@example.com")).resolves.toMatchObject({
      passwordHash: null,
      lastLoginIp: "203.0.113.9",
    });
    expect(repository.hubUserIdentities.get("google:google-subject-123")).toBeDefined();

    const repeatedResponse = await app.request("http://user/api/v1/user/oauth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential: "valid-google-credential" }),
    });
    const repeatedBody: unknown = await repeatedResponse.json();
    if (!isRecord(repeatedBody)) throw new Error("expected an object response");
    expect(authResponseSchema.parse(repeatedBody.data).user.id).toBe(authentication.user.id);
    expect(repository.hubUsers.size).toBe(1);
  });

  it("links GitHub to an existing verified-email account instead of creating a duplicate", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser(user(knownId, "alice@example.com", "password123"));

    const response = await app.request("http://user/api/v1/user/oauth/github", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: "valid-github-code",
        code_verifier: "v".repeat(43),
      }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { user: { id: knownId } } });
    expect(repository.hubUsers.size).toBe(1);
    expect(repository.hubUserIdentities.get("github:987654")).toBe(knownId);
  });

  it("rejects invalid OAuth credentials without leaking provider details", async () => {
    const { app } = fixture();
    const response = await app.request("http://user/api/v1/user/oauth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential: "invalid" }),
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ code: 410010, message: "invalid OAuth credential" });
  });

  it("refreshes Hub access tokens without rotating the refresh token", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser(user(knownId, "alice@example.com", "password123"));

    const response = await app.request("http://user/api/v1/user/token/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: `refresh:user:${knownId}` }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      code: 0,
      message: "ok",
      data: {
        access_token: `access:user:${knownId}`,
        token_type: "Bearer",
        expires_in: 900,
      },
    });
  });

  it("rejects invalid, cross-actor, disabled-user and deleted-user refresh tokens", async () => {
    const { app, repository } = fixture();
    const deletedUserId = "3a4df12b-c70d-42c4-a3df-d947e8034671";
    await repository.createHubUser({
      ...user(knownId, "disabled@example.com", "password123"),
      status: "disabled",
    });
    await repository.createHubUser({
      ...user(deletedUserId, "deleted@example.com", "password123"),
      isDeleted: true,
    });

    const refresh = async (path: string, refreshToken: string) =>
      await app.request(`http://user${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
    const invalid = await refresh("/api/v1/user/token/refresh", "not-a-token");
    const crossActor = await refresh("/api/v1/admin/token/refresh", `refresh:user:${knownId}`);
    const disabled = await refresh("/api/v1/user/token/refresh", `refresh:user:${knownId}`);
    const deleted = await refresh("/api/v1/user/token/refresh", `refresh:user:${deletedUserId}`);

    for (const response of [invalid, crossActor, disabled, deleted]) {
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ code: 410009, message: "invalid refresh token" });
    }
  });

  it("keeps Hub and Admin identity stores separate", async () => {
    const { app, repository, service, tokens } = fixture();
    await repository.createHubUser(user("hub-id", "same@example.com", "hub-password"));
    await service.createAdminUser("Admin", "same@example.com", "admin-password");

    const response = await app.request("http://user/api/v1/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "same@example.com", password: "admin-password" }),
    });
    expect(response.status).toBe(200);
    expect(tokens.lastActor).toBe(ActorType.AdminUser);
    expect(await response.json()).toMatchObject({ data: { user: { username: "Admin" } } });

    const hubLoginWithAdminPassword = await app.request("http://user/api/v1/user/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "same@example.com", password: "admin-password" }),
    });
    expect(hubLoginWithAdminPassword.status).toBe(401);
    expect(await hubLoginWithAdminPassword.json()).toEqual({
      code: 410003,
      message: "invalid email or password",
    });
  });

  it("does not expose public Admin registration", async () => {
    const { app } = fixture();
    const response = await app.request("http://user/api/v1/admin/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Admin",
        email: "admin@example.com",
        password: "password123",
      }),
    });

    expect(response.status).toBe(404);
  });

  it("allows an active Admin to create another Admin", async () => {
    const { app, repository, tokens } = fixture();
    await repository.createAdminUser({
      ...user(knownId, "root@example.com", "root-password"),
      username: "Root",
    });

    const created = await app.request("http://user/api/v1/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-ID": knownId },
      body: JSON.stringify({
        username: " Operator ",
        email: " Operator@Example.COM ",
        password: "operator-password",
      }),
    });

    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      code: 0,
      message: "ok",
      data: { username: "Operator", email: "operator@example.com" },
    });

    const login = await app.request("http://user/api/v1/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "operator@example.com",
        password: "operator-password",
      }),
    });
    expect(login.status).toBe(200);
    expect(tokens.lastActor).toBe(ActorType.AdminUser);
  });

  it("lets an active Admin list, inspect, edit and delete Admin users", async () => {
    const { app, repository } = fixture();
    await repository.createAdminUser({
      ...user(knownId, "root@example.com", "root-password"),
      username: "Root",
    });
    const managedAdminId = "7427108d-868d-476f-a6ea-3c665c57dc82";
    await repository.createAdminUser({
      ...user(managedAdminId, "operator@example.com", "operator-password"),
      username: "Operator",
    });
    const adminHeader = { "X-Admin-ID": knownId };

    const list = await app.request("http://user/api/v1/admin/users?status=active", {
      headers: adminHeader,
    });
    expect(list.status).toBe(200);
    const listBody = await list.json<{
      data: { items: Array<Record<string, unknown>> };
    }>();
    expect(listBody.data.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: managedAdminId,
          username: "Operator",
          email: "operator@example.com",
          status: "active",
        }),
      ]),
    );

    const detail = await app.request(`http://user/api/v1/admin/users/${managedAdminId}`, {
      headers: adminHeader,
    });
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ data: { id: managedAdminId } });

    const updated = await app.request(`http://user/api/v1/admin/users/${managedAdminId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...adminHeader },
      body: JSON.stringify({
        username: "Support",
        email: "support@example.com",
        contact_info: { telegram: "@support" },
        status: "disabled",
      }),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      data: {
        id: managedAdminId,
        username: "Support",
        email: "support@example.com",
        contact_info: { telegram: "@support" },
        status: "disabled",
      },
    });

    const login = await app.request("http://user/api/v1/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "support@example.com", password: "operator-password" }),
    });
    expect(login.status).toBe(403);

    for (const iteration of [1, 2]) {
      const deleted = await app.request(`http://user/api/v1/admin/users/${managedAdminId}`, {
        method: "DELETE",
        headers: adminHeader,
      });
      expect(deleted.status, `delete iteration ${iteration}`).toBe(200);
    }
    const detailAfterDelete = await app.request(
      `http://user/api/v1/admin/users/${managedAdminId}`,
      { headers: adminHeader },
    );
    expect(detailAfterDelete.status).toBe(404);
  });

  it("revokes the current Admin refresh token on logout", async () => {
    const { app, repository } = fixture();
    await repository.createAdminUser({
      ...user(knownId, "root@example.com", "root-password"),
      username: "Root",
    });
    const refreshToken = `refresh:admin:${knownId}`;

    const logout = await app.request("http://user/api/v1/admin/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-ID": knownId },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    expect(logout.status).toBe(200);
    expect(await logout.json()).toEqual({ code: 0, message: "ok", data: { revoked: true } });

    const refresh = await app.request("http://user/api/v1/admin/token/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    expect(refresh.status).toBe(401);
    expect(await refresh.json()).toEqual({ code: 410009, message: "invalid refresh token" });
  });

  it("lets an active Admin manage and search Hub users", async () => {
    const { app, repository } = fixture();
    await repository.createAdminUser({
      ...user(knownId, "root@example.com", "root-password"),
      username: "Root",
    });
    const adminHeader = { "X-Admin-ID": knownId };
    const managedUserId = "7427108d-868d-476f-a6ea-3c665c57dc82";
    await repository.createHubUser({
      ...user(managedUserId, "alice@example.com", "password123"),
      username: "Alice",
    });

    const searched = await app.request("http://user/api/v1/admin/hub-users?q=LIC", {
      headers: adminHeader,
    });
    expect(searched.status).toBe(200);
    expect(await searched.json()).toMatchObject({
      data: {
        items: [
          {
            id: managedUserId,
            username: "Alice",
            email: "alice@example.com",
            status: "active",
          },
        ],
      },
    });

    const updated = await app.request(`http://user/api/v1/admin/hub-users/${managedUserId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...adminHeader },
      body: JSON.stringify({
        username: "Alicia",
        status: "disabled",
        contact_info: { telegram: "@alicia" },
      }),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      data: {
        username: "Alicia",
        status: "disabled",
        contact_info: { telegram: "@alicia" },
      },
    });

    const login = await app.request("http://user/api/v1/user/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com", password: "password123" }),
    });
    expect(login.status).toBe(403);

    for (const iteration of [1, 2]) {
      const deleted = await app.request(`http://user/api/v1/admin/hub-users/${managedUserId}`, {
        method: "DELETE",
        headers: adminHeader,
      });
      expect(deleted.status, `delete iteration ${iteration}`).toBe(200);
    }
    const detail = await app.request(`http://user/api/v1/admin/hub-users/${managedUserId}`, {
      headers: adminHeader,
    });
    expect(detail.status).toBe(404);

    const create = await app.request("http://user/api/v1/admin/hub-users", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...adminHeader },
      body: JSON.stringify({
        username: "New Alice",
        email: "new-alice@example.com",
        password: "new-password123",
      }),
    });
    expect(create.status).toBe(404);
  });

  it("rejects non-Admin callers when creating an Admin", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser(user(knownId, "customer@example.com", "password123"));

    const request = () => ({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Operator",
        email: "operator@example.com",
        password: "operator-password",
      }),
    });
    const anonymous = await app.request("http://user/api/v1/admin/users", request());
    const hubUser = await app.request("http://user/api/v1/admin/users", {
      ...request(),
      headers: {
        ...request().headers,
        "X-User-ID": knownId,
      },
    });
    const hubUserIdInAdminHeader = await app.request("http://user/api/v1/admin/users", {
      ...request(),
      headers: {
        ...request().headers,
        "X-Admin-ID": knownId,
      },
    });

    expect(anonymous.status).toBe(401);
    expect(hubUser.status).toBe(403);
    expect(hubUserIdInAdminHeader.status).toBe(401);
    expect(await anonymous.json()).toEqual({
      code: 410005,
      message: "authentication required",
    });
    expect(await hubUser.json()).toEqual({ code: 410006, message: "forbidden" });
  });

  it("rejects a disabled Admin when creating an Admin", async () => {
    const { app, repository } = fixture();
    await repository.createAdminUser({
      ...user(knownId, "disabled-admin@example.com", "password123"),
      status: "disabled",
    });

    const response = await app.request("http://user/api/v1/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-ID": knownId },
      body: JSON.stringify({
        username: "Operator",
        email: "operator@example.com",
        password: "operator-password",
      }),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: 410004, message: "user is disabled" });
  });

  it("returns the current Hub user only from a trusted identity header", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser({
      ...user(knownId, "alice@example.com", "password123"),
      username: "Alice",
    });
    const response = await app.request("http://user/api/v1/user/me", {
      headers: { "X-User-ID": knownId },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      code: 0,
      message: "ok",
      data: {
        id: knownId,
        username: "Alice",
        email: "alice@example.com",
        avatar_uri: null,
        contact_info: {},
      },
    });
  });

  it("replaces the current Hub user's extensible contact info", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser({
      ...user(knownId, "alice@example.com", "password123"),
      contactInfo: { telegram: "@old-name" },
    });

    const response = await app.request("http://user/api/v1/user/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User-ID": knownId },
      body: JSON.stringify({
        contact_info: {
          whatsapp: "+8613800138000",
          telegram: " @alice ",
          phone: "+14155552671",
        },
      }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: {
        contact_info: {
          whatsapp: "+8613800138000",
          telegram: "@alice",
          phone: "+14155552671",
        },
      },
    });
    await expect(repository.findHubUserById(knownId)).resolves.toMatchObject({
      contactInfo: {
        whatsapp: "+8613800138000",
        telegram: "@alice",
        phone: "+14155552671",
      },
    });
  });

  it("rejects a contact phone without an international calling code", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser(user(knownId, "alice@example.com", "password123"));

    const response = await app.request("http://user/api/v1/user/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User-ID": knownId },
      body: JSON.stringify({ contact_info: { phone: "13800138000" } }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: 410001, message: "invalid request" });
  });

  it("uploads an avatar binary without changing the current avatar", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser({
      ...user(knownId, "alice@example.com", "password123"),
      username: "Alice",
    });

    const form = new FormData();
    form.set(
      "file",
      new File([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)], "avatar.png", {
        type: "image/png",
      }),
    );
    const response = await app.request("http://user/api/v1/user/avatar", {
      method: "POST",
      headers: { "X-User-ID": knownId },
      body: form,
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      code: 0,
      message: "ok",
      data: {
        avatar_uri: "avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg",
      },
    });
    await expect(repository.findHubUserById(knownId)).resolves.toMatchObject({ avatarUri: null });
  });

  it("sets a verified OSS path as the current user's avatar URI", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser({
      ...user(knownId, "alice@example.com", "password123"),
      username: "Alice",
    });
    const avatarUri = "avatar/5d41402abc4b2a76b9719d911017c592.jpg";

    const response = await app.request("http://user/api/v1/user/avatar", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-User-ID": knownId },
      body: JSON.stringify({ avatar_uri: avatarUri }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { avatar_uri: avatarUri } });
    await expect(repository.findHubUserById(knownId)).resolves.toMatchObject({
      avatarUri,
    });
  });

  it("rejects unexpected or conflicting trusted actor headers", async () => {
    const { app } = fixture();
    const unexpected = await app.request("http://user/api/v1/user/me", {
      headers: { "X-Admin-ID": knownId },
    });
    const conflicting = await app.request("http://user/api/v1/user/me", {
      headers: { "X-User-ID": knownId, "X-Admin-ID": knownId },
    });
    const invalidId = await app.request("http://user/api/v1/user/me", {
      headers: { "X-User-ID": "not-a-uuid" },
    });

    expect(unexpected.status).toBe(403);
    expect(conflicting.status).toBe(403);
    expect(invalidId.status).toBe(401);
    expect(await unexpected.json()).toEqual({ code: 410006, message: "forbidden" });
    expect(await conflicting.json()).toEqual({ code: 410006, message: "forbidden" });
    expect(await invalidId.json()).toEqual({
      code: 410005,
      message: "authentication required",
    });
  });

  it("preserves duplicate, invalid credential and unauthorized errors", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser(user(knownId, "alice@example.com", "password123"));

    const duplicate = await app.request("http://user/api/v1/user/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Alice",
        email: "alice@example.com",
        password: "password123",
      }),
    });
    const wrongPassword = await app.request("http://user/api/v1/user/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com", password: "wrong" }),
    });
    const missingIdentity = await app.request("http://user/api/v1/user/me");

    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ code: 410002, message: "email already registered" });
    expect(wrongPassword.status).toBe(401);
    expect(await wrongPassword.json()).toEqual({
      code: 410003,
      message: "invalid email or password",
    });
    expect(missingIdentity.status).toBe(401);
    expect(await missingIdentity.json()).toEqual({
      code: 410005,
      message: "authentication required",
    });
  });

  it("maps OpenAPI request validation failures to the existing error contract", async () => {
    const { app } = fixture();
    const response = await app.request("http://user/api/v1/user/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: 410001, message: "invalid request" });
  });

  it("publishes JWKS and checks repository readiness", async () => {
    const { app } = fixture();
    const jwks = await app.request("http://user/.well-known/jwks.json");
    const ready = await app.request("http://user/readyz");
    expect(await jwks.json()).toEqual({ keys: [{ kty: "RSA", kid: "test" }] });
    expect(ready.status).toBe(200);
  });

  it("rejects a disabled user after credential validation", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser({
      ...user(knownId, "disabled@example.com", "password123"),
      status: "disabled",
    });

    const response = await app.request("http://user/api/v1/user/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "disabled@example.com", password: "password123" }),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: 410004, message: "user is disabled" });
  });
});

function user(id: string, email: string, password: string): User {
  const now = new Date("2026-10-19T08:00:00.000Z");
  return {
    id,
    username: "User",
    email,
    avatarUri: null,
    contactInfo: {},
    passwordHash: `hashed:${password}`,
    status: "active",
    isDeleted: false,
    lastLoginAt: null,
    lastLoginIp: null,
    createdAt: now,
    updatedAt: now,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
