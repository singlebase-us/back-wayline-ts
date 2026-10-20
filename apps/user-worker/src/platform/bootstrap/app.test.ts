/* eslint-disable @typescript-eslint/unbound-method -- service methods are Vitest mocks */
import { mockPort } from "@wayline/testing";
import { describe, expect, it, vi } from "vitest";
import type { JwksProvider } from "../../module/user/app/dto";
import { userErrors } from "../../module/user/domain/error";
import type { User } from "../../module/user/domain/user";
import type { UserService } from "../../module/user/service/user-service";
import { createUserApp } from "./app";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const adminId = "e2e77051-e1ae-4733-a88c-326823c576d9";
const now = new Date("2026-10-19T08:00:00.000Z");

describe("user worker", () => {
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
    vi.mocked(service.setContactInfo).mockResolvedValue({
      ...user,
      contactInfo: { telegram: "@alice" },
    });

    const me = await app.request("http://user/api/v1/user/me", {
      headers: { "X-User-ID": userId },
    });
    expect(me.status).toBe(200);
    expect(service.getHubUser).toHaveBeenCalledWith(userId);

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
  const jwks: JwksProvider = { jwks: async () => ({ keys: [{ kty: "RSA", kid: "test" }] }) };
  return { service, app: createUserApp({ readiness, service, jwks }) };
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
