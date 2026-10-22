import { ActorType } from "@wayline/common/identity";
import { MockFetcher } from "@wayline/testing";
import { describe, expect, it } from "vitest";
import type { TokenVerifier } from "../../module/identity/domain/token-verifier";
import { createGatewayApp, type GatewayBindings } from "./app";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";

function testEnv(userService: MockFetcher): GatewayBindings {
  return {
    GATEWAY_USER_SERVICE: userService,
    GATEWAY_HUB_SERVICE: new MockFetcher(() => new Response("hub")),
    GATEWAY_AI_SERVICE: new MockFetcher(() => new Response("ai")),
    GATEWAY_OSS_SERVICE: new MockFetcher(() => new Response("oss")),
    GATEWAY_VERSION: "test",
  };
}

describe("gateway worker", () => {
  it("answers CORS preflight requests without calling downstream services", async () => {
    const downstream = new MockFetcher(() => new Response("unexpected"));
    const app = createGatewayApp({ verifier: rejectingVerifier() });
    const response = await app.request(
      "http://gateway/user/api/v1/admin/login",
      {
        method: "OPTIONS",
        headers: {
          Origin: "http://localhost:5173",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "authorization,content-type",
        },
      },
      testEnv(downstream),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe("authorization,content-type");
    expect(response.headers.get("Access-Control-Max-Age")).toBe("86400");
    expect(response.headers.get("X-Request-ID")).toBeTruthy();
    expect(downstream.requests).toHaveLength(0);
  });

  it("allows responses to be read from any origin", async () => {
    const app = createGatewayApp({ verifier: rejectingVerifier() });
    const env = testEnv(new MockFetcher(() => new Response("unexpected")));
    const localhost = await app.request(
      "http://gateway/api/v1/health",
      { headers: { Origin: "http://127.0.0.1:5173" } },
      env,
    );
    const externalSite = await app.request(
      "http://gateway/api/v1/health",
      { headers: { Origin: "https://untrusted.example" } },
      env,
    );

    expect(localhost.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(localhost.headers.get("Access-Control-Expose-Headers")).toBe("X-Request-ID");
    expect(externalSite.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("reports health without calling a downstream service", async () => {
    const downstream = new MockFetcher(() => new Response("unexpected"));
    const app = createGatewayApp({ verifier: rejectingVerifier() });
    const response = await app.request("http://gateway/api/v1/health", {}, testEnv(downstream));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      code: 0,
      message: "ok",
      data: { status: "ok", service: "back-wayline-gateway", version: "test" },
    });
    expect(downstream.requests).toHaveLength(0);
  });

  it("strips the prefix and untrusted identity headers before forwarding", async () => {
    const downstream = new MockFetcher((request) =>
      Response.json({
        path: new URL(request.url).pathname,
        query: new URL(request.url).search,
        userId: request.headers.get("X-User-ID"),
        adminId: request.headers.get("X-Admin-ID"),
        tenantId: request.headers.get("X-Tenant-ID"),
        internalApiKey: request.headers.get("X-Internal-API-Key"),
        authClientId: request.headers.get("X-Auth-Client-ID"),
        authSessionId: request.headers.get("X-Auth-Session-ID"),
        legacyAuthScopes: request.headers.get("X-Auth-Scopes"),
        authorization: request.headers.get("Authorization"),
      }),
    );
    const verifier: TokenVerifier = {
      verify: async () => ({ id: userId, actorType: ActorType.HubUser }),
    };
    const app = createGatewayApp({ verifier });
    const response = await app.request(
      "http://gateway/user/api/v1/user/me?source=web",
      {
        headers: {
          Authorization: "Bearer valid-token",
          "X-User-ID": "forged",
          "X-Admin-ID": "forged",
          "X-Tenant-ID": "forged",
          "X-Internal-API-Key": "forged",
          "X-Auth-Client-ID": "forged",
          "X-Auth-Session-ID": "forged",
          "X-Auth-Scopes": "forged",
        },
      },
      testEnv(downstream),
    );
    expect(await response.json()).toEqual({
      path: "/api/v1/user/me",
      query: "?source=web",
      userId,
      adminId: null,
      tenantId: null,
      internalApiKey: null,
      authClientId: null,
      authSessionId: null,
      legacyAuthScopes: null,
      authorization: null,
    });
  });

  it("injects verified CLI authorization context into trusted headers", async () => {
    const downstream = new MockFetcher((request) =>
      Response.json({
        userId: request.headers.get("X-User-ID"),
        clientId: request.headers.get("X-Auth-Client-ID"),
        sessionId: request.headers.get("X-Auth-Session-ID"),
      }),
    );
    const verifier: TokenVerifier = {
      verify: async () => ({
        id: userId,
        actorType: ActorType.HubUser,
        cli: {
          clientId: "wayline-cli",
          sessionId: "3a372ce7-8b2a-4074-bc85-67c66d261f62",
        },
      }),
    };
    const app = createGatewayApp({ verifier });
    const env = {
      ...testEnv(new MockFetcher(() => new Response("user"))),
      GATEWAY_HUB_SERVICE: downstream,
    };
    const response = await app.request(
      "http://gateway/hub/api/v1/organizations",
      { headers: { Authorization: "Bearer cli-access-token" } },
      env,
    );

    expect(await response.json()).toEqual({
      userId,
      clientId: "wayline-cli",
      sessionId: "3a372ce7-8b2a-4074-bc85-67c66d261f62",
    });
  });

  it("confines CLI credentials to allowlisted User APIs and current-session routes", async () => {
    const user = new MockFetcher(() => new Response("user"));
    const verifier: TokenVerifier = {
      verify: async () => ({
        id: userId,
        actorType: ActorType.HubUser,
        cli: {
          clientId: "wayline-cli",
          sessionId: "3a372ce7-8b2a-4074-bc85-67c66d261f62",
        },
      }),
    };
    const app = createGatewayApp({ verifier });

    const forbidden = await app.request(
      "http://gateway/user/api/v1/user/me",
      { headers: { Authorization: "Bearer cli-access-token" } },
      testEnv(user),
    );
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json<{ error: { code: string } }>()).toMatchObject({
      error: { code: "gateway_cli_route_forbidden" },
    });
    expect(user.requests).toHaveLength(0);

    const hub = new MockFetcher(() => new Response("hub"));
    const blockedWrite = await app.request(
      `http://gateway/hub/api/v1/organizations/${userId}`,
      { method: "PATCH", headers: { Authorization: "Bearer cli-access-token" } },
      { ...testEnv(user), GATEWAY_HUB_SERVICE: hub },
    );
    expect(blockedWrite.status).toBe(403);
    expect(hub.requests).toHaveLength(0);

    const session = await app.request(
      "http://gateway/user/api/v1/user/cli/session",
      { headers: { Authorization: "Bearer cli-access-token" } },
      testEnv(user),
    );
    expect(session.status).toBe(200);
    expect(user.requests).toHaveLength(1);
  });

  it("allows CLI workflow tools but blocks online editor and organization writes", async () => {
    const hub = new MockFetcher(() => new Response("hub"));
    const verifier: TokenVerifier = {
      verify: async () => ({
        id: userId,
        actorType: ActorType.HubUser,
        cli: {
          clientId: "wayline-cli",
          sessionId: "3a372ce7-8b2a-4074-bc85-67c66d261f62",
        },
      }),
    };
    const app = createGatewayApp({ verifier });
    const env = {
      ...testEnv(new MockFetcher(() => new Response("user"))),
      GATEWAY_HUB_SERVICE: hub,
    };
    const headers = { Authorization: "Bearer cli-access-token" };
    const allowed: Array<[string, string]> = [
      ["GET", "/hub/api/v1/organizations"],
      ["POST", `/hub/api/v1/organizations/${userId}/task-groups`],
      ["PATCH", `/hub/api/v1/task-groups/${userId}?organization_id=${userId}`],
      ["GET", `/hub/api/v1/delivery-requests/${userId}/context?organization_id=${userId}`],
      [
        "POST",
        `/hub/api/v1/delivery-requests/${userId}/version-submissions?organization_id=${userId}`,
      ],
      [
        "POST",
        `/hub/api/v1/delivery-requests/${userId}/changes/${userId}/commands?organization_id=${userId}`,
      ],
      ["GET", `/hub/api/v1/developer-profiles/${userId}`],
    ];
    for (const [method, path] of allowed) {
      expect((await app.request(`http://gateway${path}`, { method, headers }, env)).status).toBe(
        200,
      );
    }

    const blocked: Array<[string, string]> = [
      ["POST", "/hub/api/v1/organizations"],
      ["POST", `/hub/api/v1/delivery-requests/${userId}/edit-lease`],
      ["GET", `/hub/api/v1/delivery-requests/${userId}/context`],
      ["GET", "/hub/api/v1/admin/delivery-requests"],
    ];
    for (const [method, path] of blocked) {
      expect((await app.request(`http://gateway${path}`, { method, headers }, env)).status).toBe(
        403,
      );
    }
    expect(hub.requests).toHaveLength(allowed.length);
  });

  it("lets browser credentials use the same User APIs without the CLI allowlist", async () => {
    const hub = new MockFetcher(() => new Response("hub"));
    const app = createGatewayApp({
      verifier: { verify: async () => ({ id: userId, actorType: ActorType.HubUser }) },
    });
    const env = {
      ...testEnv(new MockFetcher(() => new Response("user"))),
      GATEWAY_HUB_SERVICE: hub,
    };

    const response = await app.request(
      `http://gateway/hub/api/v1/organizations/${userId}`,
      { method: "PATCH", headers: { Authorization: "Bearer web-access-token" } },
      env,
    );
    expect(response.status).toBe(200);
    expect(hub.requests).toHaveLength(1);
  });

  it("forwards an invalid token as an anonymous request", async () => {
    const downstream = new MockFetcher((request) =>
      Response.json({ userId: request.headers.get("X-User-ID") }),
    );
    const app = createGatewayApp({ verifier: rejectingVerifier() });
    const response = await app.request(
      "http://gateway/user/api/v1/user/me",
      { headers: { Authorization: "Bearer invalid", "X-User-ID": "forged" } },
      testEnv(downstream),
    );
    expect(await response.json()).toEqual({ userId: null });
  });

  it("routes OSS requests through its service binding", async () => {
    const oss = new MockFetcher((request) =>
      Response.json({ path: new URL(request.url).pathname }),
    );
    const app = createGatewayApp({ verifier: rejectingVerifier() });
    const env = {
      ...testEnv(new MockFetcher(() => new Response("user"))),
      GATEWAY_OSS_SERVICE: oss,
    };

    const response = await app.request(
      "http://gateway/oss/api/v1/objects/metadata?path=a",
      {},
      env,
    );

    expect(await response.json()).toEqual({ path: "/api/v1/objects/metadata" });
    expect(oss.requests).toHaveLength(1);
  });

  it("rejects root and unknown routes using the gateway error contract", async () => {
    const app = createGatewayApp({ verifier: rejectingVerifier() });
    const env = testEnv(new MockFetcher(() => new Response("unexpected")));
    const root = await app.request("http://gateway/", {}, env);
    const missing = await app.request("http://gateway/missing", {}, env);
    expect(root.status).toBe(503);
    expect(await root.json<{ error: { code: string } }>()).toMatchObject({
      error: { code: "gateway_root_forbidden" },
    });
    expect(missing.status).toBe(404);
  });

  it("preserves the upstream timeout error contract", async () => {
    const downstream = new MockFetcher(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener(
            "abort",
            () => {
              reject(new Error("request aborted"));
            },
            { once: true },
          );
        }),
    );
    const app = createGatewayApp({ verifier: rejectingVerifier() });
    const env = { ...testEnv(downstream), GATEWAY_UPSTREAM_TIMEOUT_MS: "1" };
    const response = await app.request("http://gateway/user/healthz", {}, env);

    expect(response.status).toBe(504);
    expect(await response.json<{ error: { code: string } }>()).toMatchObject({
      error: { code: "gateway_upstream_timeout" },
    });
  });
});

function rejectingVerifier(): TokenVerifier {
  return { verify: () => Promise.reject(new Error("invalid token")) };
}
