import { ServiceBindingJwksVerifier } from "./module/identity/infra/service-binding-jwks-verifier";
import {
  createGatewayApp,
  fetchGatewayWorker,
  type GatewayBindings,
} from "./platform/bootstrap/app";

interface Env extends GatewayBindings {
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  JWKS_FETCH_TIMEOUT_MS: string;
}

let app: ReturnType<typeof createGatewayApp> | undefined;

export default {
  async fetch(request: Request, env: Env, executionContext: ExecutionContext): Promise<Response> {
    app ??= createGatewayApp({
      verifier: new ServiceBindingJwksVerifier(env.USER_SERVICE, {
        issuer: env.JWT_ISSUER,
        audience: env.JWT_AUDIENCE,
        fetchTimeoutMs: positiveInteger(env.JWKS_FETCH_TIMEOUT_MS, 3_000),
      }),
    });
    return await fetchGatewayWorker(request, env, executionContext, app);
  },
};

function positiveInteger(input: string, fallback: number): number {
  const value = Number.parseInt(input, 10);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}
