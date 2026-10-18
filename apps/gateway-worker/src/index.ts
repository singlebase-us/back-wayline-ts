import { ServiceBindingJwksVerifier } from "./module/identity/infra/service-binding-jwks-verifier";
import {
  createGatewayApp,
  fetchGatewayWorker,
  type GatewayBindings,
} from "./platform/bootstrap/app";

interface Env extends GatewayBindings {
  GATEWAY_JWT_ISSUER: string;
  GATEWAY_JWT_AUDIENCE: string;
  GATEWAY_JWKS_FETCH_TIMEOUT_MS: string;
}

let app: ReturnType<typeof createGatewayApp> | undefined;

export default {
  async fetch(request: Request, env: Env, executionContext: ExecutionContext): Promise<Response> {
    app ??= createGatewayApp({
      verifier: new ServiceBindingJwksVerifier(env.GATEWAY_USER_SERVICE, {
        issuer: env.GATEWAY_JWT_ISSUER,
        audience: env.GATEWAY_JWT_AUDIENCE,
        fetchTimeoutMs: positiveInteger(env.GATEWAY_JWKS_FETCH_TIMEOUT_MS, 3_000),
      }),
    });
    return await fetchGatewayWorker(request, env, executionContext, app);
  },
};

function positiveInteger(input: string, fallback: number): number {
  const value = Number.parseInt(input, 10);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}
