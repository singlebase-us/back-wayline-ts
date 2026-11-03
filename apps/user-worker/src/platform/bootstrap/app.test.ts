/* eslint-disable @typescript-eslint/unbound-method -- service methods are Vitest mocks */
import { mockPort } from "@wayline/testing";
import { describe, expect, it, vi } from "vitest";
import type { JwksProvider } from "../../module/user/app/dto";
import type { CliAuthUseCases } from "../../module/cli-auth/service/cli-auth-service";
import { DeviceTokenError } from "../../module/cli-auth/domain/error";
import { userErrors } from "../../module/user/domain/error";
import type { User } from "../../module/user/domain/user";
import type { UserService } from "../../module/user/service/user-service";
import { createUserApp } from "./app";
import { PasswordResetService } from "../../module/user/service/password-reset-service";
import type { UserRepository } from "../../module/user/domain/repository";
import type { PasswordHasher } from "../../module/user/domain/password-hasher";
import { PasswordValidator } from "../../module/user/infra/password-validator";
import { buildPasswordResetToken } from "../../module/user/domain/password-reset";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const adminId = "e2e77051-e1ae-4733-a88c-326823c576d9";
const now = new Date("2026-10-19T08:00:00.000Z");

describe("user worker", () => {
  it("serves anonymous password recovery with uniform responses and validated passwords", async () => {
    const users = mockPort<UserRepository>({ findHubUserByEmail: async () => null });
    const reset = new PasswordResetService(
      users,
      mockPort<PasswordHasher>({ hash: async () => "new-hash" }),
      new PasswordValidator(),
      { deliver: async () => "sent" },
    );
    const app = createUserApp({
      readiness: { check: async () => undefined },
      service: mockPort<UserService>(),
      jwks: { jwks: async () => ({ keys: [] }) },
      cliAuth: mockPort<CliAuthUseCases>(),
      passwordReset: reset,
    });
    const request = (endpoint: string, body: unknown) =>
      app.request(`http://user/api/v1/user/password/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const accepted = await request("forgot", { email: " Alice@Example.COM " });
    expect(accepted.status).toBe(200);
    expect(accepted.headers.get("Cache-Control")).toBe("no-store");
    expect(await accepted.json()).toEqual({ code: 0, message: "ok", data: { accepted: true } });
    expect((await request("forgot", { email: "bad" })).status).toBe(400);
    expect((await request("reset", { token: "a".repeat(32), password: "1234" })).status).toBe(400);
    const invalid = await request("reset", { token: "bad", password: "new-password" });
    expect(invalid.status).toBe(401);
    expect(await invalid.json()).toMatchObject({ code: 410017 });
    users.findUsablePasswordReset = async () =>
      buildPasswordResetToken(
        { id: crypto.randomUUID(), hubUserId: userId, tokenHash: "a".repeat(64) },
        new Date(),
      );
    users.consumePasswordReset = async () => true;
    const successful = await request("reset", { token: "a".repeat(32), password: "new-password" });
    expect(successful.status).toBe(200);
    expect(await successful.json()).toEqual({ code: 0, message: "ok", data: { reset: true } });
  });

  it("reports unavailable recovery consistently without configured email", async () => {
    const users = mockPort<UserRepository>();
    const app = createUserApp({
      readiness: { check: async () => undefined },
      service: mockPort<UserService>(),
      jwks: { jwks: async () => ({ keys: [] }) },
      cliAuth: mockPort<CliAuthUseCases>(),
      passwordReset: new PasswordResetService(
        users,
        mockPort<PasswordHasher>(),
        new PasswordValidator(),
      ),
    });
    const response = await app.request("http://user/api/v1/user/password/forgot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com" }),
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 410016 });
    expect(users.findHubUserByEmail).not.toHaveBeenCalled();
  });
  it("uses the user API namespace instead of the legacy hub namespace", async () => {
    const { app } = fixture();

    expect((await app.request("http://user/api/v1/hub/register", { method: "POST" })).status).toBe(
      404,
    );
    expect((await app.request("http://user/api/v1/hub/login", { method: "POST" })).status).toBe(
      404,
    );
    expect((await app.request("http://user/api/v1/hub/me")).status).toBe(404);
  });

  it("maps registration input, client IP and authentication output", async () => {
    const { app, service } = fixture();
    vi.mocked(service.registerHubUser).mockResolvedValue(authentication());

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
      data: {
        access_token: "access-token",
        refresh_token: "refresh-token",
        user: { id: userId, username: "Alice" },
      },
    });
    expect(service.registerHubUser).toHaveBeenCalledWith(
      { username: " Alice ", email: " Alice@Example.COM ", password: "password123" },
      "203.0.113.8",
    );
  });

  it("maps OAuth and refresh-token routes to the service boundary", async () => {
    const { app, service } = fixture();
    vi.mocked(service.loginHubUserWithGoogle).mockResolvedValue(authentication());
    vi.mocked(service.refreshHubUserToken).mockResolvedValue({
      accessToken: "new-access-token",
      accessExpiresIn: 900,
    });

    const oauth = await app.request("http://user/api/v1/user/oauth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential: "google-id-token" }),
    });
    expect(oauth.status).toBe(200);
    expect(service.loginHubUserWithGoogle).toHaveBeenCalledWith(
      { credential: "google-id-token" },
      "",
    );

    const refresh = await app.request("http://user/api/v1/user/token/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: "refresh-token" }),
    });
    expect(await refresh.json()).toEqual({
      code: 0,
      message: "ok",
      data: { access_token: "new-access-token", token_type: "Bearer", expires_in: 900 },
    });
    expect(service.refreshHubUserToken).toHaveBeenCalledWith({ refreshToken: "refresh-token" });
  });

  it("revokes the current Hub user's submitted refresh token", async () => {
    const { app, service } = fixture();

    const response = await app.request("http://user/api/v1/user/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User-ID": userId },
      body: JSON.stringify({ refresh_token: "refresh-token" }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ code: 0, message: "ok", data: { revoked: true } });
    expect(service.logoutHubUser).toHaveBeenCalledWith(userId, {
      refreshToken: "refresh-token",
    });
  });

  it("exposes the CLI device flow without leaking tokens through the user identity routes", async () => {
    const { app, cliAuth } = fixture();
    vi.mocked(cliAuth.createDeviceAuthorization).mockResolvedValue({
      authorization: {
        id: "3a372ce7-8b2a-4074-bc85-67c66d261f62",
        deviceCodeHash: "stored-hmac",
        userCodeHash: "stored-hmac",
        clientId: "wayline-cli",
        deviceName: "Alice laptop",
        status: "pending",
        hubUserId: null,
        pollIntervalSeconds: 5,
        lastPolledAt: null,
        expiresAt: new Date(now.getTime() + 600_000),
        approvedAt: null,
        deniedAt: null,
        consumedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      deviceCode: "device-code",
      userCode: "ABCD-EFGH",
      verificationUri: "https://app.example.com/cli/activate",
      verificationUriComplete: "https://app.example.com/cli/activate?user_code=ABCD-EFGH",
      expiresIn: 600,
      interval: 5,
    });
    vi.mocked(cliAuth.exchangeDeviceCode).mockRejectedValue(
      new DeviceTokenError("authorization_pending"),
    );

    const created = await app.request("http://user/api/v1/user/cli/device-authorizations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: "wayline-cli",
        device_name: "Alice laptop",
      }),
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      data: {
        device_code: "device-code",
        user_code: "ABCD-EFGH",
        expires_in: 600,
        interval: 5,
      },
    });

    const pending = await app.request("http://user/api/v1/user/cli/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        client_id: "wayline-cli",
        device_code: "device-code",
      }),
    });
    expect(pending.status).toBe(400);
    expect(await pending.json()).toEqual({ error: "authorization_pending" });

    const malformed = await app.request("http://user/api/v1/user/cli/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant_type: "unsupported" }),
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "invalid_request" });
  });

  it("requires both trusted user and CLI session context for session operations", async () => {
    const { app, cliAuth } = fixture();
    vi.mocked(cliAuth.getSession).mockResolvedValue({
      id: "3a372ce7-8b2a-4074-bc85-67c66d261f62",
      clientId: "wayline-cli",
      displayName: "Alice laptop",
      status: "active",
      absoluteExpiresAt: new Date(now.getTime() + 2_592_000_000),
      idleExpiresAt: new Date(now.getTime() + 604_800_000),
      lastUsedAt: now,
      createdAt: now,
    });

    expect((await app.request("http://user/api/v1/user/cli/session")).status).toBe(401);
    const response = await app.request("http://user/api/v1/user/cli/session", {
      headers: {
        "X-User-ID": userId,
        "X-Auth-Client-ID": "wayline-cli",
        "X-Auth-Session-ID": "3a372ce7-8b2a-4074-bc85-67c66d261f62",
      },
    });
    expect(response.status).toBe(200);
    expect(cliAuth.getSession).toHaveBeenCalledWith(
      userId,
      "3a372ce7-8b2a-4074-bc85-67c66d261f62",
      "wayline-cli",
    );
  });

  it("rejects CLI credentials on user routes that do not opt in", async () => {
    const { app, service } = fixture();
    const response = await app.request("http://user/api/v1/user/me", {
      headers: {
        "X-User-ID": userId,
        "X-Auth-Client-ID": "wayline-cli",
        "X-Auth-Session-ID": "3a372ce7-8b2a-4074-bc85-67c66d261f62",
      },
    });

    expect(response.status).toBe(403);
    expect(service.getHubUser).not.toHaveBeenCalled();
  });

  it("does not let an existing CLI token approve another device authorization", async () => {
    const { app, cliAuth } = fixture();
    const response = await app.request(
      "http://user/api/v1/user/cli/device-authorizations/decision",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-User-ID": userId,
          "X-Auth-Client-ID": "wayline-cli",
          "X-Auth-Session-ID": "3a372ce7-8b2a-4074-bc85-67c66d261f62",
        },
        body: JSON.stringify({ user_code: "ABCD-EFGH", decision: "approve" }),
      },
    );

    expect(response.status).toBe(403);
    expect(cliAuth.decideDeviceAuthorization).not.toHaveBeenCalled();
  });

  it("keeps admin management routes behind trusted Admin identity", async () => {
    const { app, service } = fixture();
    vi.mocked(service.listAdminUsersByAdmin).mockResolvedValue({
      items: [userRecord(adminId, "Admin", "admin@example.com")],
      nextCursor: null,
    });

    expect((await app.request("http://user/api/v1/admin/users")).status).toBe(401);
    expect(
      (
        await app.request("http://user/api/v1/admin/users", {
          headers: { "X-User-ID": userId },
        })
      ).status,
    ).toBe(403);

    const response = await app.request("http://user/api/v1/admin/users", {
      headers: { "X-Admin-ID": adminId },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { items: [{ id: adminId }] } });
    expect(service.listAdminUsersByAdmin).toHaveBeenCalledWith(adminId, { limit: 20 });
  });

  it("returns and updates only the Hub user selected by the trusted identity header", async () => {
    const { app, service } = fixture();
    const user = userRecord();
    vi.mocked(service.getHubUser).mockResolvedValue(user);
    vi.mocked(service.updateCurrentHubUser).mockResolvedValue({
      ...user,
      username: "Alice Chen",
    });
    vi.mocked(service.setContactInfo).mockResolvedValue({
      ...user,
      contactInfo: { telegram: "@alice" },
    });

    const me = await app.request("http://user/api/v1/user/me", {
      headers: { "X-User-ID": userId },
    });
    expect(me.status).toBe(200);
    expect(service.getHubUser).toHaveBeenCalledWith(userId);

    const updated = await app.request("http://user/api/v1/user/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-User-ID": userId },
      body: JSON.stringify({ username: " Alice Chen " }),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ data: { username: "Alice Chen" } });
    expect(service.updateCurrentHubUser).toHaveBeenCalledWith(userId, {
      username: "Alice Chen",
    });

    const contact = await app.request("http://user/api/v1/user/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User-ID": userId },
      body: JSON.stringify({ contact_info: { telegram: "@alice" } }),
    });
    expect(contact.status).toBe(200);
    expect(service.setContactInfo).toHaveBeenCalledWith(userId, {
      contactInfo: { telegram: "@alice" },
    });

    const invalidPhone = await app.request("http://user/api/v1/user/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User-ID": userId },
      body: JSON.stringify({ contact_info: { phone: "13800138000" } }),
    });
    expect(invalidPhone.status).toBe(400);
  });

  it("rejects conflicting actor headers before invoking user use cases", async () => {
    const { app, service } = fixture();
    const response = await app.request("http://user/api/v1/user/me", {
      headers: { "X-User-ID": userId, "X-Admin-ID": adminId },
    });

    expect(response.status).toBe(403);
    expect(service.getHubUser).not.toHaveBeenCalled();
  });

  it("preserves service errors and OpenAPI validation errors", async () => {
    const { app, service } = fixture();
    vi.mocked(service.registerHubUser).mockRejectedValue(userErrors.emailAlreadyExists);

    const duplicate = await app.request("http://user/api/v1/user/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "Alice", email: "alice@example.com", password: "secret" }),
    });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ code: 410002, message: "email already registered" });

    const malformed = await app.request("http://user/api/v1/user/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "Alice" }),
    });
    expect(malformed.status).toBe(400);
  });

  it("gates the internal profile lookup on the tenant marker and never returns email", async () => {
    const { app, service } = fixture();
    const tenant = "b7c808f9-7979-4cb5-ac33-79b21c5befdb";
    vi.mocked(service.lookupHubUserProfiles).mockResolvedValue([
      { id: userId, username: "Alice", avatarUri: null },
    ]);
    const lookupRequest = (tenantId: string | null, ids: string[]) =>
      app.request("http://user/api/v1/internal/hub-users/lookup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(tenantId ? { "X-Tenant-ID": tenantId } : {}),
        },
        body: JSON.stringify({ ids }),
      });

    const anonymous = await lookupRequest(null, [userId]);
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual({ code: 410005, message: "authentication required" });
    expect(service.lookupHubUserProfiles).not.toHaveBeenCalled();

    const lookup = await lookupRequest(tenant, [userId]);
    expect(lookup.status).toBe(200);
    // 响应只有名字和头像：toEqual 的严格形状保证邮箱与密码散列不会被序列化出去。
    expect(await lookup.json()).toEqual({
      code: 0,
      message: "ok",
      data: { items: [{ id: userId, username: "Alice", avatar_uri: null }] },
    });
    expect(service.lookupHubUserProfiles).toHaveBeenCalledWith([userId]);

    expect((await lookupRequest(tenant, [])).status).toBe(400);
    expect((await lookupRequest(tenant, ["not-a-uuid"])).status).toBe(400);
    expect(
      (
        await lookupRequest(
          tenant,
          Array.from({ length: 101 }, () => userId),
        )
      ).status,
    ).toBe(400);
  });

  it("publishes JWKS and reports readiness independently from service mocks", async () => {
    let pings = 0;
    const { app } = fixture({ check: async () => void (pings += 1) });

    expect(await (await app.request("http://user/.well-known/jwks.json")).json()).toEqual({
      keys: [{ kty: "RSA", kid: "test" }],
    });
    expect((await app.request("http://user/healthz")).status).toBe(200);
    expect((await app.request("http://user/readyz")).status).toBe(200);
    expect(pings).toBe(1);
  });
});

function fixture(readiness: { check(): Promise<void> } = { check: async () => undefined }) {
  const service = mockPort<UserService>();
  const cliAuth = mockPort<CliAuthUseCases>();
  const jwks: JwksProvider = { jwks: async () => ({ keys: [{ kty: "RSA", kid: "test" }] }) };
  return { service, cliAuth, app: createUserApp({ readiness, service, jwks, cliAuth }) };
}

function authentication() {
  return {
    accessToken: "access-token",
    accessExpiresIn: 900,
    refreshToken: "refresh-token",
    refreshExpiresIn: 2_592_000,
    user: userRecord(),
  };
}

function userRecord(id = userId, username = "Alice", email = "alice@example.com"): User {
  return {
    id,
    username,
    email,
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
}
