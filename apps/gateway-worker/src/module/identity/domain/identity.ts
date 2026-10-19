import type { ActorType } from "@wayline/common/identity";

export interface Principal {
  id: string;
  actorType: ActorType;
}
