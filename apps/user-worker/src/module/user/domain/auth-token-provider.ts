import type { ActorType } from "@wayline/common/identity";

export interface IssuedToken {
  token: string;
  expiresIn: number;
}

export interface RefreshTokenPrincipal {
  subject: string;
  actorType: ActorType;
  tokenId: string;
  expiresAt: Date;
}

export interface AuthTokenProvider {
  issueAccess(subject: string, actorType: ActorType): Promise<IssuedToken>;
  issueRefresh(subject: string, actorType: ActorType): Promise<IssuedToken>;
  verifyRefresh(token: string): Promise<RefreshTokenPrincipal | null>;
}
