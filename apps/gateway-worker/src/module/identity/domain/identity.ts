export type ActorType = "user" | "admin";

export interface Principal {
  id: string;
  actorType: ActorType;
}
