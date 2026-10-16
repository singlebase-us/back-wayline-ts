import type { GatewayBindings, ServiceBinding } from "../../../platform/cloudflare/bindings";
import type { RouteTarget } from "../domain/route";

const bindingByTarget = {
  user: "USER_SERVICE",
  hub: "HUB_SERVICE",
  ai: "AI_SERVICE",
} as const satisfies Record<RouteTarget, keyof GatewayBindings>;

export function serviceBindingFor(env: GatewayBindings, target: RouteTarget): ServiceBinding {
  return env[bindingByTarget[target]];
}
