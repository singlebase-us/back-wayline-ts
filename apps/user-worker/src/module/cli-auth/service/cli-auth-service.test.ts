/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/unbound-method -- Vitest asymmetric matchers and service-port mocks */
import { mockPort } from "@wayline/testing";
import { describe, expect, it, vi } from "vitest";
import type { AuthTokenProvider } from "../../user/domain/auth-token-provider";
import type { UserRepository } from "../../user/domain/repository";
import type { CliSession, User } from "../../user/domain/user";
import { DeviceTokenError } from "../domain/error";
import type { CliAuthRepository } from "../domain/repository";
import type { CliSecretProvider, ParsedOpaqueToken } from "../domain/secret-provider";
import { CliAuthService } from "./cli-auth-service";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const sessionId = "3a372ce7-8b2a-4074-bc85-67c66d261f62";
const now = new Date("2026-10-22T08:00:00.000Z");

describe("CliAuthService", () => {
  it("creates a device authorization without persisting raw codes", async () => {
    const { repository, service } = fixture();

    const created = await service.createDeviceAuthorization({
      clientId: "wayline-cli",
      deviceName: "Alice laptop",
    });

    expect(created).toMatchObject({
      deviceCode: expect.stringContaining("device."),
      userCode: "ABCD-EFGH",
      verificationUri: "https://app.example.com/cli/activate",
      verificationUriComplete: "https://app.example.com/cli/activate?user_code=ABCD-EFGH",
      expiresIn: 600,
      interval: 5,
    });
    expect(repository.createDeviceAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceCodeHash: expect.stringMatching(/^hash-[0-9]+$/u),
        userCodeHash: testHash("ABCDEFGH"),
        clientId: "wayline-cli",
        deviceName: "Alice laptop",
      }),
    );
    const persisted = vi.mocked(repository.createDeviceAuthorization).mock.calls[0]?.[0];
    expect(JSON.stringify(persisted)).not.toContain(created.deviceCode);
    expect(JSON.stringify(persisted)).not.toContain(created.userCode);
  });

  it("maps device polling state to RFC 8628 errors", async () => {
    const { repository, service } = fixture();
    vi.mocked(repository.exchangeDeviceAuthorization).mockResolvedValue({ outcome: "pending" });

    const error = await service
      .exchangeDeviceCode({ clientId: "wayline-cli", deviceCode: `device.${sessionId}` })
      .catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(DeviceTokenError);
    expect(error).toMatchObject({ oauthCode: "authorization_pending" });
  });

  it("issues CLI claims only after an approved device authorization is consumed", async () => {
    const { repository, service, tokens } = fixture();
    vi.mocked(repository.exchangeDeviceAuthorization).mockImplementation(async ({ session }) => ({
      outcome: "success",
      session: {
        ...session,
        hubUserId: userId,
        clientId: "wayline-cli",
        displayName: "Alice laptop",
      },
    }));

    const result = await service.exchangeDeviceCode({
      clientId: "wayline-cli",
      deviceCode: `device.${sessionId}`,
    });

    expect(tokens.issueCliAccess).toHaveBeenCalledWith(userId, {
      clientId: "wayline-cli",
      sessionId: expect.any(String),
    });
    expect(result).toMatchObject({
      accessToken: "cli-access-token",
      refreshToken: expect.stringContaining("refresh."),
      accessExpiresIn: 600,
      refreshExpiresIn: 604_800,
    });
  });

  it("rotates a refresh token and turns replay or expiry into invalid_grant", async () => {
    const { repository, service } = fixture();
    vi.mocked(repository.rotateSession)
      .mockResolvedValueOnce({ outcome: "success", session: activeSession() })
      .mockResolvedValueOnce({ outcome: "replayed" });

    const first = await service.refresh({
      clientId: "wayline-cli",
      refreshToken: `refresh.${sessionId}.old`,
    });
    expect(first.refreshToken).not.toBe(`refresh.${sessionId}.old`);
    expect(repository.rotateSession).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId,
        currentRefreshTokenHash: testHash(`refresh.${sessionId}.old`),
        nextRefreshTokenHash: expect.stringMatching(/^hash-[0-9]+$/u),
      }),
    );

    const error = await service
      .refresh({ clientId: "wayline-cli", refreshToken: `refresh.${sessionId}.old` })
      .catch((cause: unknown) => cause);
    expect(error).toMatchObject({ oauthCode: "invalid_grant" });
  });

  it("requires an active Hub User before accepting a browser decision", async () => {
    const { repository, service, users } = fixture();
    vi.mocked(users.findHubUserById).mockResolvedValue(activeUser());
    vi.mocked(repository.decideDeviceAuthorization).mockResolvedValue("success");

    await expect(
      service.decideDeviceAuthorization(userId, "abcd-efgh", "approve"),
    ).resolves.toBeUndefined();
    expect(repository.decideDeviceAuthorization).toHaveBeenCalledWith({
      userCodeHash: testHash("ABCDEFGH"),
      hubUserId: userId,
      decision: "approve",
      now,
    });
  });

  it("lets the activation page inspect only a pending code for an active user", async () => {
    const { repository, service, users } = fixture();
    vi.mocked(users.findHubUserById).mockResolvedValue(activeUser());
    vi.mocked(repository.findPendingDeviceAuthorization).mockResolvedValue({
      id: sessionId,
      deviceCodeHash: "device-hash",
      userCodeHash: testHash("ABCDEFGH"),
      clientId: "wayline-cli",
      deviceName: "Alice laptop",
      status: "pending",
      hubUserId: null,
      pollIntervalSeconds: 5,
      lastPolledAt: null,
      expiresAt: new Date(now.getTime() + 600_000),
      approvedAt: null,
      deniedAt: null,
      consumedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    await expect(service.inspectDeviceAuthorization(userId, "abcd-efgh")).resolves.toEqual({
      clientId: "wayline-cli",
      deviceName: "Alice laptop",
      requestedAt: now,
      expiresAt: new Date(now.getTime() + 600_000),
    });
    expect(repository.findPendingDeviceAuthorization).toHaveBeenCalledWith(
      testHash("ABCDEFGH"),
      now,
    );
  });
});

function fixture() {
  const repository = mockPort<CliAuthRepository>();
  const users = mockPort<UserRepository>();
  const tokens = mockPort<AuthTokenProvider>({
    issueCliAccess: vi.fn(async () => ({ token: "cli-access-token", expiresIn: 600 })),
  });
  const secrets = new TestSecrets();
  return {
    repository,
    users,
    tokens,
    service: new CliAuthService(
      repository,
      users,
      tokens,
      secrets,
      {
        verificationUri: "https://app.example.com/cli/activate",
        deviceAuthorizationTtlSeconds: 600,
        devicePollIntervalSeconds: 5,
        sessionAbsoluteTtlSeconds: 2_592_000,
        sessionIdleTtlSeconds: 604_800,
      },
      () => now,
    ),
  };
}

class TestSecrets implements CliSecretProvider {
  private refreshGeneration = 0;

  createDeviceCode(id: string): string {
    return `device.${id}`;
  }

  createRefreshToken(id: string): string {
    this.refreshGeneration += 1;
    return `refresh.${id}.${this.refreshGeneration}`;
  }

  createUserCode(): string {
    return "ABCD-EFGH";
  }

  parseDeviceCode(value: string): ParsedOpaqueToken | null {
    const id = value.startsWith("device.") ? value.slice("device.".length) : "";
    return id ? { id, token: value } : null;
  }

  parseRefreshToken(value: string): ParsedOpaqueToken | null {
    const [, id] = value.split(".");
    return value.startsWith("refresh.") && id ? { id, token: value } : null;
  }

  normalizeUserCode(value: string): string | null {
    const normalized = value.toUpperCase().replaceAll("-", "");
    return normalized.length === 8 ? normalized : null;
  }

  async hash(value: string): Promise<string> {
    return testHash(value);
  }
}

function testHash(value: string): string {
  return `hash-${[...value].reduce((total, char) => total + char.codePointAt(0)!, 0)}`;
}

function activeSession(): CliSession {
  return {
    id: sessionId,
    hubUserId: userId,
    clientId: "wayline-cli",
    displayName: "Alice laptop",
    refreshTokenHash: "hash",
    refreshGeneration: 1,
    status: "active",
    absoluteExpiresAt: new Date(now.getTime() + 2_592_000_000),
    idleExpiresAt: new Date(now.getTime() + 604_800_000),
    lastUsedAt: now,
    revokedAt: null,
    revokeReason: null,
    createdAt: now,
    updatedAt: now,
  };
}

function activeUser(): User {
  return {
    id: userId,
    username: "Alice",
    email: "alice@example.com",
    avatarUri: null,
    contactInfo: {},
    passwordHash: "hash",
    status: "active",
    isDeleted: false,
    lastLoginAt: null,
    lastLoginIp: null,
    createdAt: now,
    updatedAt: now,
  };
}
