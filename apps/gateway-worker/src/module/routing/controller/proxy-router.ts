import { ActorType } from "@wayline/common/identity";
import { internalHeaders } from "@wayline/contracts";
import { logger, type Logger } from "@wayline/platform/observability/logger";
import { Hono } from "hono";
import type { GatewayBindings, ServiceBinding } from "../../../platform/cloudflare/bindings";
import type { GatewayEnvironment } from "../../../platform/http/context";
import type { GatewayErrorBody } from "../app/gateway-error-dto";
import { gatewayErrors } from "../domain/errors";
import type { GatewayErrorStatus, GatewayRoutingError } from "../domain/errors";
import type { RouteResolver } from "../domain/route";
import type { RouteTarget } from "../domain/route";

export type ResolveUpstream = (env: GatewayBindings, target: RouteTarget) => ServiceBinding;

export function createProxyRouter(
  resolver: RouteResolver,
  resolveUpstream: ResolveUpstream,
  log: Logger = logger,
): Hono<GatewayEnvironment> {
  const router = new Hono<GatewayEnvironment>();
  router.all("/", (c) => gatewayError(c, gatewayErrors.rootForbidden));
  router.all("*", async (c) => {
    const sourceUrl = new URL(c.req.url);
    const route = resolver.resolve(sourceUrl.pathname);
    if (!route) return gatewayError(c, gatewayErrors.routeNotFound);
    const principal = c.get("principal");
    if (principal?.cli && !cliRouteAllowed(c.req.method, sourceUrl)) {
      return gatewayError(c, gatewayErrors.cliRouteForbidden);
    }

    const upstreamUrl = new URL(route.upstreamPath, `https://${route.target}.internal`);
    upstreamUrl.search = sourceUrl.search;
    const headers = trustedHeaders(c.req.raw.headers, principal);
    const timeoutSignal = AbortSignal.timeout(
      positiveInteger(c.env.GATEWAY_UPSTREAM_TIMEOUT_MS, 30_000),
    );
    const requestInit: RequestInit = {
      method: c.req.method,
      headers,
      redirect: "manual",
      signal: AbortSignal.any([c.req.raw.signal, timeoutSignal]),
    };
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      requestInit.body = c.req.raw.body;
    }
    try {
      return await resolveUpstream(c.env, route.target).fetch(
        new Request(upstreamUrl, requestInit),
      );
    } catch (error) {
      log.log("error", "service binding request failed", {
        target: route.target,
        request_id: c.get("requestId"),
        error: error instanceof Error ? error.message : String(error),
      });
      return gatewayError(
        c,
        timeoutSignal.aborted ? gatewayErrors.upstreamTimeout : gatewayErrors.upstreamUnavailable,
      );
    }
  });
  return router;
}

function trustedHeaders(
  source: Headers,
  principal: GatewayEnvironment["Variables"]["principal"],
): Headers {
  const headers = new Headers(source);
  headers.delete("Authorization");
  headers.delete(internalHeaders.userId);
  headers.delete(internalHeaders.adminId);
  headers.delete(internalHeaders.tenantId);
  headers.delete(internalHeaders.apiKey);
  for (const name of [...headers.keys()]) {
    if (name.toLowerCase().startsWith("x-auth-")) headers.delete(name);
  }
  if (principal?.actorType === ActorType.HubUser) {
    headers.set(internalHeaders.userId, principal.id);
  }
  if (principal?.actorType === ActorType.AdminUser) {
    headers.set(internalHeaders.adminId, principal.id);
  }
  if (principal?.actorType === ActorType.HubUser && principal.cli) {
    headers.set(internalHeaders.authClientId, principal.cli.clientId);
    headers.set(internalHeaders.authSessionId, principal.cli.sessionId);
  }
  return headers;
}

function cliRouteAllowed(method: string, url: URL): boolean {
  const path = url.pathname;
  if (path === "/user/api/v1/user/cli/session") return method === "GET" || method === "DELETE";
  const rules: Array<[string, RegExp, organizationBounded?: boolean]> = [
    ["GET", /^\/hub\/api\/v1\/organizations(?:\/[^/]+)?$/u],
    ["GET", /^\/hub\/api\/v1\/organizations\/[^/]+\/(?:task-groups|delivery-requests)$/u],
    ["POST", /^\/hub\/api\/v1\/organizations\/[^/]+\/(?:task-groups|delivery-requests)$/u],
    ["PATCH", /^\/hub\/api\/v1\/task-groups\/[^/]+$/u, true],
    ["DELETE", /^\/hub\/api\/v1\/task-groups\/[^/]+$/u, true],
    ["GET", /^\/hub\/api\/v1\/delivery-requests\/[^/]+$/u, true],
    ["PATCH", /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/content$/u, true],
    ["PUT", /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/task-group$/u, true],
    [
      "GET",
      /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/(?:context|versions|version-diff|changes|task-graph|task-execution)$/u,
      true,
    ],
    ["POST", /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/(?:version-submissions|changes)$/u, true],
    ["GET", /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/versions\/[^/]+$/u, true],
    ["GET", /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/changes\/[^/]+$/u, true],
    ["POST", /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/changes\/[^/]+\/commands$/u, true],
    [
      "GET",
      /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/task-graph\/nodes\/[^/]+\/comments$/u,
      true,
    ],
    ["GET", /^\/hub\/api\/v1\/developer-profiles(?:\/[^/]+)?$/u],
  ];
  return rules.some(
    ([allowedMethod, pattern, organizationBounded]) =>
      method === allowedMethod &&
      pattern.test(path) &&
      (!organizationBounded || Boolean(url.searchParams.get("organization_id"))),
  );
}

function gatewayError(
  c: {
    get(key: "requestId"): string;
    json(body: GatewayErrorBody, status: GatewayErrorStatus): Response;
  },
  error: GatewayRoutingError,
): Response {
  return c.json(
    {
      error: {
        code: error.code,
        message: error.publicMessage,
        request_id: c.get("requestId"),
      },
    },
    error.status,
  );
}

function positiveInteger(input: string | undefined, fallback: number): number {
  if (input === undefined) return fallback;
  const value = Number.parseInt(input, 10);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}
