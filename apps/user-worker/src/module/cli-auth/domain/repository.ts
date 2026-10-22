import type { CliDeviceAuthorization, CliSession } from "../../user/domain/user";

export type DeviceDecisionOutcome = "success" | "invalid" | "expired" | "already_decided";

export type DeviceExchangeResult =
  | { outcome: "success"; session: CliSession }
  | { outcome: "pending" | "slow_down" | "denied" | "expired" | "invalid" };

export type SessionRotationResult =
  { outcome: "success"; session: CliSession } | { outcome: "invalid" | "expired" | "replayed" };

export interface CliAuthRepository {
  createDeviceAuthorization(authorization: CliDeviceAuthorization): Promise<void>;
  findPendingDeviceAuthorization(
    userCodeHash: string,
    now: Date,
  ): Promise<CliDeviceAuthorization | null>;
  decideDeviceAuthorization(input: {
    userCodeHash: string;
    hubUserId: string;
    decision: "approve" | "deny";
    now: Date;
  }): Promise<DeviceDecisionOutcome>;
  exchangeDeviceAuthorization(input: {
    authorizationId: string;
    deviceCodeHash: string;
    now: Date;
    session: Omit<CliSession, "hubUserId" | "clientId" | "displayName">;
  }): Promise<DeviceExchangeResult>;
  rotateSession(input: {
    sessionId: string;
    currentRefreshTokenHash: string;
    nextRefreshTokenHash: string;
    idleTtlSeconds: number;
    now: Date;
  }): Promise<SessionRotationResult>;
  findSession(id: string, hubUserId: string): Promise<CliSession | null>;
  revokeSession(id: string, hubUserId: string, now: Date, reason: string): Promise<boolean>;
}
