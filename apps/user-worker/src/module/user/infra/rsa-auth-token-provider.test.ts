import { ActorType, TokenUse } from "@wayline/common/identity";
import { createLocalJWKSet, exportPKCS8, generateKeyPair, jwtVerify, SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";
import { RsaAuthTokenProvider } from "./rsa-auth-token-provider";

const subject = "9f723f10-b43b-4a79-9a22-97c1de38cf27";

async function createProviderFixture(): Promise<{
  provider: RsaAuthTokenProvider;
  privateKey: CryptoKey;
}> {
  const { privateKey } = await generateKeyPair("RS256", {
    modulusLength: 2048,
    extractable: true,
  });
  return {
    privateKey,
    provider: new RsaAuthTokenProvider({
      privateKeyPem: await exportPKCS8(privateKey),
      kid: "user-key",
      issuer: "wayline",
      accessAudience: "wayline-api",
      refreshAudience: "wayline-refresh",
      accessTtlSeconds: 900,
      hubRefreshTtlSeconds: 2_592_000,
      adminRefreshTtlSeconds: 604_800,
      cliAccessTtlSeconds: 600,
    }),
  };
}

async function createProvider(): Promise<RsaAuthTokenProvider> {
  return (await createProviderFixture()).provider;
}

describe("RsaAuthTokenProvider", () => {
  it("issues refresh strictly after the watermark even for an immediate same-second login", async () => {
    const provider = await createProvider();
    const now = new Date("2026-10-25T08:00:00.500Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    try {
      const old = await provider.issueRefresh(subject, ActorType.HubUser);
      const renewed = await provider.issueRefresh(subject, ActorType.HubUser, now);
      const oldPrincipal = await provider.verifyRefresh(old.token);
      const newPrincipal = await provider.verifyRefresh(renewed.token);
      expect(oldPrincipal!.issuedAt <= now).toBe(true);
      expect(newPrincipal!.issuedAt > now).toBe(true);
      expect(newPrincipal!.issuedAt.getTime() - now.getTime()).toBeLessThanOrEqual(1000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("requires a signed iat on refresh tokens", async () => {
    const { provider, privateKey } = await createProviderFixture();
    const token = await new SignJWT({ actor_type: ActorType.HubUser, token_use: TokenUse.Refresh })
      .setProtectedHeader({ alg: "RS256", kid: "user-key" })
      .setSubject(subject)
      .setIssuer("wayline")
      .setAudience("wayline-refresh")
      .setJti(crypto.randomUUID())
      .setExpirationTime(Math.floor(Date.now() / 1000) + 60)
      .sign(privateKey);
    await expect(provider.verifyRefresh(token)).resolves.toBeNull();
  });
  it("issues an access token with the access-only contract", async () => {
    const provider = await createProvider();
    const issued = await provider.issueAccess(subject, ActorType.HubUser);
    const result = await jwtVerify(issued.token, createLocalJWKSet(await provider.jwks()), {
      issuer: "wayline",
      audience: "wayline-api",
      algorithms: ["RS256"],
    });

    expect(result.payload).toMatchObject({
      sub: subject,
      actor_type: ActorType.HubUser,
      token_use: TokenUse.Access,
    });
    expect(result.payload.jti).toEqual(expect.any(String));
    expect(issued.expiresIn).toBe(900);
  });

  it("issues and verifies actor-specific refresh tokens", async () => {
    const provider = await createProvider();
    const hubToken = await provider.issueRefresh(subject, ActorType.HubUser);
    const adminToken = await provider.issueRefresh(subject, ActorType.AdminUser);

    const hubPrincipal = await provider.verifyRefresh(hubToken.token);
    expect(hubPrincipal).toMatchObject({
      subject,
      actorType: ActorType.HubUser,
    });
    expect(typeof hubPrincipal?.tokenId).toBe("string");
    expect(hubPrincipal?.expiresAt).toEqual(expect.any(Date));
    await expect(provider.verifyRefresh(adminToken.token)).resolves.toMatchObject({
      actorType: ActorType.AdminUser,
    });
    expect(hubToken.expiresIn).toBe(2_592_000);
    expect(adminToken.expiresIn).toBe(604_800);
  });

  it("issues a short-lived CLI access token with delegated authorization claims", async () => {
    const provider = await createProvider();
    const issued = await provider.issueCliAccess(subject, {
      clientId: "wayline-cli",
      sessionId: "3a372ce7-8b2a-4074-bc85-67c66d261f62",
    });
    const result = await jwtVerify(issued.token, createLocalJWKSet(await provider.jwks()), {
      issuer: "wayline",
      audience: "wayline-api",
      algorithms: ["RS256"],
    });

    expect(result.payload).toMatchObject({
      sub: subject,
      actor_type: ActorType.HubUser,
      token_use: TokenUse.Access,
      azp: "wayline-cli",
      sid: "3a372ce7-8b2a-4074-bc85-67c66d261f62",
    });
    expect(issued.expiresIn).toBe(600);
  });

  it("does not accept an access token as a refresh token", async () => {
    const provider = await createProvider();
    const accessToken = await provider.issueAccess(subject, ActorType.HubUser);

    await expect(provider.verifyRefresh(accessToken.token)).resolves.toBeNull();
    await expect(provider.verifyRefresh("not-a-jwt")).resolves.toBeNull();
  });

  it("rejects an expired refresh token", async () => {
    const { provider, privateKey } = await createProviderFixture();
    const expiredToken = await new SignJWT({
      actor_type: ActorType.HubUser,
      token_use: TokenUse.Refresh,
    })
      .setProtectedHeader({ alg: "RS256", kid: "user-key" })
      .setSubject(subject)
      .setIssuer("wayline")
      .setAudience("wayline-refresh")
      .setJti(crypto.randomUUID())
      .setIssuedAt(Math.floor(Date.now() / 1000) - 120)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(privateKey);

    await expect(provider.verifyRefresh(expiredToken)).resolves.toBeNull();
  });
});
