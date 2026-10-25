import type { ActorType } from "@wayline/common/identity";

export interface IssuedToken {
  token: string;
  expiresIn: number;
}

export interface RefreshTokenPrincipal {
  subject: string;
  actorType: ActorType;
  tokenId: string;
  issuedAt: Date;
  expiresAt: Date;
}

export interface CliAccessGrant {
  clientId: string;
  sessionId: string;
}

export interface AuthTokenProvider {
  issueAccess(subject: string, actorType: ActorType): Promise<IssuedToken>;
  issueCliAccess(subject: string, grant: CliAccessGrant): Promise<IssuedToken>;
  issueRefresh(subject: string, actorType: ActorType, issuedAfter?: Date): Promise<IssuedToken>;
  verifyRefresh(token: string): Promise<RefreshTokenPrincipal | null>;
}
