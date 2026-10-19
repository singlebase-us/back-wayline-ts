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
  GATEWAY_USER_SERVICE: new HttpServiceBinding(requiredEnvironment("GATEWAY_USER_SERVICE_URL")),
  GATEWAY_HUB_SERVICE: new HttpServiceBinding(requiredEnvironment("GATEWAY_HUB_SERVICE_URL")),
  GATEWAY_AI_SERVICE: new HttpServiceBinding(requiredEnvironment("GATEWAY_AI_SERVICE_URL")),
  GATEWAY_OSS_SERVICE: new HttpServiceBinding(requiredEnvironment("GATEWAY_OSS_SERVICE_URL")),
  GATEWAY_VERSION: environment("GATEWAY_VERSION", "dev"),
  GATEWAY_UPSTREAM_TIMEOUT_MS: String(integerEnvironment("GATEWAY_UPSTREAM_TIMEOUT_MS", 30_000)),
};
const app = createGatewayApp({
  verifier: new ServiceBindingJwksVerifier(bindings.GATEWAY_USER_SERVICE, {
    issuer: environment("GATEWAY_JWT_ISSUER", "wayline"),
    audience: environment("GATEWAY_JWT_AUDIENCE", "wayline-api"),
    fetchTimeoutMs: integerEnvironment("GATEWAY_JWKS_FETCH_TIMEOUT_MS", 3_000),
  }),
});

startNodeServer({
  service: "back-wayline-gateway",
  fetch: (request) => app.fetch(request, bindings),
});
