import type { ActorType } from "@wayline/common/identity";
import type { CliAuthorizationContext } from "@wayline/common/identity";

export interface Principal {
  id: string;
  actorType: ActorType;
  cli?: CliAuthorizationContext;
}
