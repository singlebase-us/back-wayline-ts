import { ActorType } from "@wayline/common/identity";
import { describe, expect, it } from "vitest";
import type { JwksProvider } from "../../module/user/app/dto";
import type {
  AvatarStorage,
  CreateAvatarUploadInput,
} from "../../module/user/domain/avatar-storage";
import { AvatarObjectNotFoundError } from "../../module/user/domain/error";
import type { PasswordHasher } from "../../module/user/domain/password-hasher";
import type { TokenIssuer } from "../../module/user/domain/token-issuer";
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

class TestTokens implements TokenIssuer, JwksProvider {
  lastActor?: ActorType;
  async issue(subject: string, actorType: ActorType) {
    this.lastActor = actorType;
    return { token: `${actorType}:${subject}`, expiresIn: 3600 };
  }
  async jwks() {
    return { keys: [{ kty: "RSA", kid: "test" }] };
  }
}

class TestAvatarStorage implements AvatarStorage {
  missing = false;

  async createUpload(input: CreateAvatarUploadInput) {
    return {
      uri: `${input.businessCode}/${input.objectName}`,
      uploadUrl: "https://storage.example/upload",
      token: "signed-token",
      method: "PUT" as const,
    };
  }

  async verifyObject(): Promise<void> {
    if (this.missing) throw new AvatarObjectNotFoundError();
  }
}

function fixture() {
  const repository = new InMemoryUserRepository();
  const tokens = new TestTokens();
  const avatarStorage = new TestAvatarStorage();
  const service = new UserService(
    repository,
    new TestHasher(),
    new PasswordValidator(),
    tokens,
    avatarStorage,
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
      database: { ping: async () => undefined },
      avatarStorage,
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
    expect(await response.json()).toMatchObject({
      code: 0,
      data: {
        token_type: "Bearer",
        expires_in: 3600,
        user: { username: "Alice", email: "alice@example.com" },
      },
    });
    expect(tokens.lastActor).toBe(ActorType.HubUser);
    await expect(repository.findHubUserByEmail("alice@example.com")).resolves.toMatchObject({
      lastLoginIp: "203.0.113.8",
    });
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
      },
    });
  });

  it("creates an avatar upload URL with a deterministic OSS path", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser({
      ...user(knownId, "alice@example.com", "password123"),
      username: "Alice",
    });

    const response = await app.request("http://user/api/v1/user/avatar/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User-ID": knownId },
      body: JSON.stringify({ filename: "hello.txt" }),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      code: 0,
      message: "ok",
      data: {
        avatar_uri: `avatar-${knownId}/Alice-2e54144ba487ae25d03a3caba233da71`,
        upload_url: "https://storage.example/upload",
        token: "signed-token",
        method: "PUT",
      },
    });
  });

  it("sets a verified OSS path as the current user's avatar URI", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser({
      ...user(knownId, "alice@example.com", "password123"),
      username: "Alice",
    });
    const avatarUri = `avatar-${knownId}/Alice-2e54144ba487ae25d03a3caba233da71`;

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
    passwordHash: `hashed:${password}`,
    status: "active",
    isDeleted: false,
    lastLoginAt: null,
    lastLoginIp: null,
    createdAt: now,
    updatedAt: now,
  };
}
