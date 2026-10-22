import type { AuthTokenProvider } from "../../user/domain/auth-token-provider";
import type { UserRepository } from "../../user/domain/repository";
import type { CliSession } from "../../user/domain/user";
import type {
  CliSessionView,
  CliTokenResult,
  CreatedDeviceAuthorization,
  DeviceAuthorizationView,
  DeviceAuthorizationDecision,
} from "../domain/cli-auth";
import { cliClient } from "../domain/cli-auth";
import { cliAuthErrors, DeviceTokenError, type DeviceTokenErrorCode } from "../domain/error";
import type { CliAuthRepository } from "../domain/repository";
import type { CliSecretProvider } from "../domain/secret-provider";

export interface CliAuthOptions {
  verificationUri: string;
  deviceAuthorizationTtlSeconds: number;
  devicePollIntervalSeconds: number;
  sessionAbsoluteTtlSeconds: number;
  sessionIdleTtlSeconds: number;
}

export interface CliAuthUseCases {
  createDeviceAuthorization(request: {
    clientId: string;
    deviceName: string;
  }): Promise<CreatedDeviceAuthorization>;
  inspectDeviceAuthorization(hubUserId: string, userCode: string): Promise<DeviceAuthorizationView>;
  decideDeviceAuthorization(
    hubUserId: string,
    userCode: string,
    decision: DeviceAuthorizationDecision,
  ): Promise<void>;
  exchangeDeviceCode(request: { clientId: string; deviceCode: string }): Promise<CliTokenResult>;
  refresh(request: { clientId: string; refreshToken: string }): Promise<CliTokenResult>;
  getSession(hubUserId: string, sessionId: string, clientId: string): Promise<CliSessionView>;
  revokeSession(hubUserId: string, sessionId: string, clientId: string): Promise<void>;
}

export class CliAuthService implements CliAuthUseCases {
  constructor(
    private readonly repository: CliAuthRepository,
    private readonly users: UserRepository,
    private readonly tokens: AuthTokenProvider,
    private readonly secrets: CliSecretProvider,
    private readonly options: CliAuthOptions,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async createDeviceAuthorization(request: {
    clientId: string;
    deviceName: string;
  }): Promise<CreatedDeviceAuthorization> {
    this.requireRegisteredClient(request.clientId);
    const now = this.now();
    const id = crypto.randomUUID();
    const deviceCode = this.secrets.createDeviceCode(id);
    const userCode = this.secrets.createUserCode();
    const normalizedUserCode = this.secrets.normalizeUserCode(userCode);
    if (!normalizedUserCode) throw cliAuthErrors.invalidRequest;
    const authorization = {
      id,
      deviceCodeHash: await this.secrets.hash(deviceCode),
      userCodeHash: await this.secrets.hash(normalizedUserCode),
      clientId: cliClient.id,
      deviceName: request.deviceName,
      status: "pending" as const,
      hubUserId: null,
      pollIntervalSeconds: this.options.devicePollIntervalSeconds,
      lastPolledAt: null,
      expiresAt: addSeconds(now, this.options.deviceAuthorizationTtlSeconds),
      approvedAt: null,
      deniedAt: null,
      consumedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.repository.createDeviceAuthorization(authorization);
    const verificationUri = new URL(this.options.verificationUri);
    const verificationUriComplete = new URL(verificationUri);
    verificationUriComplete.searchParams.set("user_code", userCode);
    return {
      authorization,
      deviceCode,
      userCode,
      verificationUri: verificationUri.toString(),
      verificationUriComplete: verificationUriComplete.toString(),
      expiresIn: this.options.deviceAuthorizationTtlSeconds,
      interval: this.options.devicePollIntervalSeconds,
    };
  }

  async decideDeviceAuthorization(
    hubUserId: string,
    userCode: string,
    decision: DeviceAuthorizationDecision,
  ): Promise<void> {
    const user = await this.users.findHubUserById(hubUserId);
    if (!user || user.status !== "active") throw cliAuthErrors.unauthorized;
    const normalized = this.secrets.normalizeUserCode(userCode);
    if (!normalized) throw cliAuthErrors.invalidUserCode;
    const outcome = await this.repository.decideDeviceAuthorization({
      userCodeHash: await this.secrets.hash(normalized),
      hubUserId,
      decision,
      now: this.now(),
    });
    if (outcome === "success") return;
    if (outcome === "already_decided") throw cliAuthErrors.authorizationAlreadyDecided;
    throw cliAuthErrors.invalidUserCode;
  }

  async inspectDeviceAuthorization(
    hubUserId: string,
    userCode: string,
  ): Promise<DeviceAuthorizationView> {
    const user = await this.users.findHubUserById(hubUserId);
    if (!user || user.status !== "active") throw cliAuthErrors.unauthorized;
    const normalized = this.secrets.normalizeUserCode(userCode);
    if (!normalized) throw cliAuthErrors.invalidUserCode;
    const authorization = await this.repository.findPendingDeviceAuthorization(
      await this.secrets.hash(normalized),
      this.now(),
    );
    if (!authorization) throw cliAuthErrors.invalidUserCode;
    return {
      clientId: authorization.clientId,
      deviceName: authorization.deviceName,
      requestedAt: authorization.createdAt,
      expiresAt: authorization.expiresAt,
    };
  }

  async exchangeDeviceCode(request: {
    clientId: string;
    deviceCode: string;
  }): Promise<CliTokenResult> {
    if (request.clientId !== cliClient.id) throw new DeviceTokenError("invalid_client");
    const parsed = this.secrets.parseDeviceCode(request.deviceCode);
    if (!parsed) throw new DeviceTokenError("invalid_grant");
    const now = this.now();
    const sessionId = crypto.randomUUID();
    const refreshToken = this.secrets.createRefreshToken(sessionId);
    const absoluteExpiresAt = addSeconds(now, this.options.sessionAbsoluteTtlSeconds);
    const proposedIdleExpiresAt = addSeconds(now, this.options.sessionIdleTtlSeconds);
    const session: Omit<CliSession, "hubUserId" | "clientId" | "displayName"> = {
      id: sessionId,
      refreshTokenHash: await this.secrets.hash(refreshToken),
      refreshGeneration: 0,
      status: "active",
      absoluteExpiresAt,
      idleExpiresAt:
        proposedIdleExpiresAt < absoluteExpiresAt ? proposedIdleExpiresAt : absoluteExpiresAt,
      lastUsedAt: now,
      revokedAt: null,
      revokeReason: null,
      createdAt: now,
      updatedAt: now,
    };
    const result = await this.repository.exchangeDeviceAuthorization({
      authorizationId: parsed.id,
      deviceCodeHash: await this.secrets.hash(parsed.token),
      now,
      session,
    });
    if (result.outcome !== "success") throw new DeviceTokenError(exchangeError(result.outcome));
    return await this.issueTokenResult(result.session, refreshToken, now);
  }

  async refresh(request: { clientId: string; refreshToken: string }): Promise<CliTokenResult> {
    if (request.clientId !== cliClient.id) throw new DeviceTokenError("invalid_client");
    const parsed = this.secrets.parseRefreshToken(request.refreshToken);
    if (!parsed) throw new DeviceTokenError("invalid_grant");
    const nextRefreshToken = this.secrets.createRefreshToken(parsed.id);
    const now = this.now();
    const result = await this.repository.rotateSession({
      sessionId: parsed.id,
      currentRefreshTokenHash: await this.secrets.hash(parsed.token),
      nextRefreshTokenHash: await this.secrets.hash(nextRefreshToken),
      idleTtlSeconds: this.options.sessionIdleTtlSeconds,
      now,
    });
    if (result.outcome !== "success") throw new DeviceTokenError("invalid_grant");
    return await this.issueTokenResult(result.session, nextRefreshToken, now);
  }

  async getSession(
    hubUserId: string,
    sessionId: string,
    clientId: string,
  ): Promise<CliSessionView> {
    const session = await this.repository.findSession(sessionId, hubUserId);
    if (!session || session.clientId !== clientId) throw cliAuthErrors.sessionNotFound;
    return sessionView(session);
  }

  async revokeSession(hubUserId: string, sessionId: string, clientId: string): Promise<void> {
    const session = await this.repository.findSession(sessionId, hubUserId);
    if (!session || session.clientId !== clientId) throw cliAuthErrors.sessionNotFound;
    if (session.status !== "active") return;
    await this.repository.revokeSession(sessionId, hubUserId, this.now(), "user_logout");
  }

  private requireRegisteredClient(clientId: string): void {
    if (clientId !== cliClient.id) throw cliAuthErrors.invalidRequest;
  }

  private async issueTokenResult(
    session: CliSession,
    refreshToken: string,
    now: Date,
  ): Promise<CliTokenResult> {
    const access = await this.tokens.issueCliAccess(session.hubUserId, {
      clientId: session.clientId,
      sessionId: session.id,
    });
    return {
      accessToken: access.token,
      accessExpiresIn: access.expiresIn,
      refreshToken,
      refreshExpiresIn: Math.max(
        0,
        Math.floor(
          (Math.min(session.idleExpiresAt.getTime(), session.absoluteExpiresAt.getTime()) -
            now.getTime()) /
            1000,
        ),
      ),
    };
  }
}

function addSeconds(value: Date, seconds: number): Date {
  return new Date(value.getTime() + seconds * 1000);
}

function exchangeError(
  outcome: Exclude<
    Awaited<ReturnType<CliAuthRepository["exchangeDeviceAuthorization"]>>["outcome"],
    "success"
  >,
): DeviceTokenErrorCode {
  const errors = {
    pending: "authorization_pending",
    slow_down: "slow_down",
    denied: "access_denied",
    expired: "expired_token",
    invalid: "invalid_grant",
  } as const;
  return errors[outcome];
}

function sessionView(session: CliSession): CliSessionView {
  return {
    id: session.id,
    clientId: session.clientId,
    displayName: session.displayName,
    status: session.status,
    absoluteExpiresAt: session.absoluteExpiresAt,
    idleExpiresAt: session.idleExpiresAt,
    lastUsedAt: session.lastUsedAt,
    createdAt: session.createdAt,
  };
}
