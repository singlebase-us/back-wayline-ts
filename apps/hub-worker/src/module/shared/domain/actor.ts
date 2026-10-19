export type ActorType = "user" | "admin";

export interface ActorContext {
  type: ActorType;
  id: string;
}
