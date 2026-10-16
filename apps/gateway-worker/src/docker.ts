import {
  environment,
  integerEnvironment,
  requiredEnvironment,
  startNodeServer,
} from "@wayline/node-runtime";
import { ServiceBindingJwksVerifier } from "./module/identity/infra/service-binding-jwks-verifier";
import { createGatewayApp, type GatewayBindings } from "./platform/bootstrap/app";
import { HttpServiceBinding } from "./platform/node/http-service-binding";

const bindings: GatewayBindings = {
  USER_SERVICE: new HttpServiceBinding(requiredEnvironment("USER_SERVICE_URL")),
  HUB_SERVICE: new HttpServiceBinding(requiredEnvironment("HUB_SERVICE_URL")),
  AI_SERVICE: new HttpServiceBinding(requiredEnvironment("AI_SERVICE_URL")),
  VERSION: environment("VERSION", "dev"),
  UPSTREAM_TIMEOUT_MS: String(integerEnvironment("UPSTREAM_TIMEOUT_MS", 30_000)),
};
const app = createGatewayApp({
  verifier: new ServiceBindingJwksVerifier(bindings.USER_SERVICE, {
    issuer: environment("JWT_ISSUER", "wayline"),
    audience: environment("JWT_AUDIENCE", "wayline-api"),
    fetchTimeoutMs: integerEnvironment("JWKS_FETCH_TIMEOUT_MS", 3_000),
  }),
});

startNodeServer({
  service: "back-wayline-gateway",
  fetch: (request) => app.fetch(request, bindings),
});
