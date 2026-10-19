import type { GatewayBindings, ServiceBinding } from "../../../platform/cloudflare/bindings";
import type { RouteTarget } from "../domain/route";

const bindingByTarget = {
  user: "GATEWAY_USER_SERVICE",
  hub: "GATEWAY_HUB_SERVICE",
  ai: "GATEWAY_AI_SERVICE",
  oss: "GATEWAY_OSS_SERVICE",
} as const satisfies Record<RouteTarget, keyof GatewayBindings>;

export function serviceBindingFor(env: GatewayBindings, target: RouteTarget): ServiceBinding {
  return env[bindingByTarget[target]];
}
