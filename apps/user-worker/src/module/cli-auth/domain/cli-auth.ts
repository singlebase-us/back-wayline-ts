import type { CliDeviceAuthorization, CliSession } from "../../user/domain/user";

export const cliClient = {
  id: "wayline-cli",
} as const;

export type DeviceAuthorizationDecision = "approve" | "deny";

export interface CreatedDeviceAuthorization {
  authorization: CliDeviceAuthorization;
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  expiresIn: number;
  interval: number;
}

export interface CliTokenResult {
  accessToken: string;
  accessExpiresIn: number;
  refreshToken: string;
  refreshExpiresIn: number;
}

export interface DeviceAuthorizationView {
  clientId: string;
  deviceName: string;
  requestedAt: Date;
  expiresAt: Date;
}

export interface CliSessionView {
  id: string;
  clientId: string;
  displayName: string;
  status: CliSession["status"];
  absoluteExpiresAt: Date;
  idleExpiresAt: Date;
  lastUsedAt: Date;
  createdAt: Date;
}
