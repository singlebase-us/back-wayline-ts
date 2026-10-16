import type { ActorType } from "./user";

export interface TokenIssuer {
  issue(subject: string, actorType: ActorType): Promise<{ token: string; expiresIn: number }>;
}
