import { OpenAPIHono } from "@hono/zod-openapi";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import type { Hono } from "hono";
import { createHealthRouter } from "../../module/health/controller/health-router";
import { HealthService } from "../../module/health/service/health-service";
import { identityMiddleware } from "../../module/identity/controller/identity-middleware";
import type { TokenVerifier } from "../../module/identity/domain/token-verifier";
import { IdentityService } from "../../module/identity/service/identity-service";
import { createProxyRouter } from "../../module/routing/controller/proxy-router";
import { RouteResolver } from "../../module/routing/domain/route";
import { routes } from "../../module/routing/infra/routes";
import { serviceBindingFor } from "../../module/routing/infra/service-binding-upstream";
import type { GatewayBindings } from "../cloudflare/bindings";
import type { GatewayEnvironment } from "../http/context";

export { type GatewayBindings } from "../cloudflare/bindings";

export function createGatewayApp(dependencies: {
  verifier: TokenVerifier;
}): OpenAPIHono<GatewayEnvironment> {
  const app = new OpenAPIHono<GatewayEnvironment>();
  app.use("*", requestId, accessLog);
  app.use("*", identityMiddleware(new IdentityService(dependencies.verifier)));
  app.route("/", createHealthRouter(new HealthService()));
  app.route("/", createProxyRouter(new RouteResolver(routes), serviceBindingFor));
  return app;
}

export async function fetchGatewayWorker(
  request: Request,
  env: GatewayBindings,
  executionContext: ExecutionContext,
  app: Hono<GatewayEnvironment>,
): Promise<Response> {
  return await app.fetch(request, env, executionContext);
}
