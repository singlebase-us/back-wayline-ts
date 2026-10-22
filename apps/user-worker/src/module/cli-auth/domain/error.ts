type CliAuthErrorStatus = 400 | 401 | 403 | 404 | 409;

export class CliAuthError extends Error {
  constructor(
    readonly code: number,
    readonly status: CliAuthErrorStatus,
    readonly publicMessage: string,
  ) {
    super(publicMessage);
    this.name = "CliAuthError";
  }
}

export type DeviceTokenErrorCode =
  | "authorization_pending"
  | "slow_down"
  | "access_denied"
  | "expired_token"
  | "invalid_grant"
  | "invalid_client"
  | "invalid_request";

export class DeviceTokenError extends CliAuthError {
  constructor(readonly oauthCode: DeviceTokenErrorCode) {
    super(410100, 400, oauthCode);
    this.name = "DeviceTokenError";
  }
}

export const cliAuthErrors = {
  invalidRequest: new CliAuthError(410101, 400, "invalid CLI authorization request"),
  unauthorized: new CliAuthError(410102, 401, "CLI authentication required"),
  forbidden: new CliAuthError(410103, 403, "CLI session does not belong to this user"),
  invalidUserCode: new CliAuthError(410104, 400, "invalid or expired user code"),
  authorizationAlreadyDecided: new CliAuthError(410105, 409, "authorization already decided"),
  invalidRefreshToken: new CliAuthError(410106, 401, "invalid CLI refresh token"),
  sessionNotFound: new CliAuthError(410107, 404, "CLI session not found"),
} as const;
