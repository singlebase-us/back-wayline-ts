import { OpenAPIHono } from "@hono/zod-openapi";
import { createHealthRouter } from "@wayline/platform/health";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import type { Hono } from "hono";
import { identityMiddleware } from "../../module/identity/controller/identity-middleware";
import type { TokenVerifier } from "../../module/identity/domain/token-verifier";
import { IdentityService } from "../../module/identity/service/identity-service";
import { createProxyRouter } from "../../module/routing/controller/proxy-router";
import { RouteResolver } from "../../module/routing/domain/route";
import { routes } from "../../module/routing/infra/routes";
import { serviceBindingFor } from "../../module/routing/infra/service-binding-upstream";
import type { GatewayBindings } from "../cloudflare/bindings";
import { gatewayCors } from "../http/cors";
import type { GatewayEnvironment } from "../http/context";

export { type GatewayBindings } from "../cloudflare/bindings";

export function createGatewayApp(dependencies: {
  verifier: TokenVerifier;
}): OpenAPIHono<GatewayEnvironment> {
  const app = new OpenAPIHono<GatewayEnvironment>();
  app.use("*", requestId, accessLog);
  app.use("*", gatewayCors());
  app.use("*", identityMiddleware(new IdentityService(dependencies.verifier)));
  app.route(
    "/",
    createHealthRouter<GatewayEnvironment>({
      service: {
        name: "back-wayline-gateway",
        version: (bindings) => bindings.GATEWAY_VERSION ?? "dev",
      },
      documentRequestId: true,
    }),
  );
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
