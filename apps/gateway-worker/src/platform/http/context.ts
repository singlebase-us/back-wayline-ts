import type { Principal } from "../../module/identity/domain/identity";
import type { GatewayBindings } from "../cloudflare/bindings";

export interface GatewayVariables {
  principal: Principal | null;
}

export interface GatewayEnvironment {
  Bindings: GatewayBindings;
  Variables: GatewayVariables;
}
