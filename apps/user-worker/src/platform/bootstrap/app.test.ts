import { describe, expect, it } from "vitest";
import type { JwksProvider } from "../../module/user/app/dto";
import type { PasswordHasher } from "../../module/user/domain/password-hasher";
import type { TokenIssuer } from "../../module/user/domain/token-issuer";
import type { ActorType, User } from "../../module/user/domain/user";
import { InMemoryUserRepository } from "../../module/user/infra/in-memory-user-repository";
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

function fixture() {
  const repository = new InMemoryUserRepository();
  const tokens = new TestTokens();
  const service = new UserService(repository, new TestHasher(), tokens);
  return {
    repository,
    tokens,
    service,
    app: createUserApp({
      repository,
      hasher: new TestHasher(),
      tokens,
      database: { ping: async () => undefined },
    }),
  };
}

describe("user worker", () => {
  it("registers, normalizes and logs in a Hub user", async () => {
    const { app, repository, tokens } = fixture();
    const response = await app.request("http://user/api/v1/hub/register", {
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
    expect(tokens.lastActor).toBe("user");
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
    expect(tokens.lastActor).toBe("admin");
    expect(await response.json()).toMatchObject({ data: { user: { username: "Admin" } } });
  });

  it("returns the current Hub user only from a trusted identity header", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser({
      ...user(knownId, "alice@example.com", "password123"),
      username: "Alice",
    });
    const response = await app.request("http://user/api/v1/hub/me", {
      headers: { "X-User-ID": knownId },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      code: 0,
      message: "ok",
      data: { id: knownId, username: "Alice", email: "alice@example.com" },
    });
  });

  it("preserves duplicate, invalid credential and unauthorized errors", async () => {
    const { app, repository } = fixture();
    await repository.createHubUser(user(knownId, "alice@example.com", "password123"));

    const duplicate = await app.request("http://user/api/v1/hub/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Alice",
        email: "alice@example.com",
        password: "password123",
      }),
    });
    const wrongPassword = await app.request("http://user/api/v1/hub/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com", password: "wrong" }),
    });
    const missingIdentity = await app.request("http://user/api/v1/hub/me");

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
    const response = await app.request("http://user/api/v1/hub/register", {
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

    const response = await app.request("http://user/api/v1/hub/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "disabled@example.com", password: "password123" }),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: 410004, message: "user is disabled" });
  });
});

function user(id: string, email: string, password: string): User {
  return {
    id,
    username: "User",
    email,
    passwordHash: `hashed:${password}`,
    status: "active",
  };
}
