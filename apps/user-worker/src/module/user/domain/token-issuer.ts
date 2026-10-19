import type { ActorType } from "@wayline/common/identity";

export interface IssuedToken {
  token: string;
  expiresIn: number;
}

export interface TokenIssuer {
  issue(subject: string, actorType: ActorType): Promise<IssuedToken>;
}
