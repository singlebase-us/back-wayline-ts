import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { OAuthCredentialRejectedError, OAuthVerifiedEmailRequiredError } from "../domain/oauth";
import { GoogleIdTokenOAuthProvider } from "./google-oauth-provider";

const clientId = "wayline-web.apps.googleusercontent.com";

describe("GoogleIdTokenOAuthProvider", () => {
  it("verifies the signature, issuer, audience and verified email", async () => {
    const fixture = await googleFixture();
    const credential = await fixture.token();

    await expect(fixture.provider.authenticate(credential)).resolves.toEqual({
      provider: "google",
      subject: "google-user-123",
      email: "alice@example.com",
      emailVerified: true,
      username: "Alice",
    });
  });

  it("rejects a token issued for another client", async () => {
    const fixture = await googleFixture();
    const credential = await fixture.token({ audience: "other-client" });

    await expect(fixture.provider.authenticate(credential)).rejects.toBeInstanceOf(
      OAuthCredentialRejectedError,
    );
  });

  it("rejects an unexpected issuer and an expired token", async () => {
    const fixture = await googleFixture();

    await expect(
      fixture.provider.authenticate(await fixture.token({ issuer: "https://example.com" })),
    ).rejects.toBeInstanceOf(OAuthCredentialRejectedError);
    await expect(
      fixture.provider.authenticate(await fixture.token({ expirationTime: "-1s" })),
    ).rejects.toBeInstanceOf(OAuthCredentialRejectedError);
  });

  it("requires a verified email", async () => {
    const fixture = await googleFixture();
    const credential = await fixture.token({ emailVerified: false });

    await expect(fixture.provider.authenticate(credential)).rejects.toBeInstanceOf(
      OAuthVerifiedEmailRequiredError,
    );
  });
});

async function googleFixture() {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const key = await exportJWK(publicKey);
  const fetcher = (async () =>
    new Response(JSON.stringify({ keys: [{ ...key, kid: "google-key", alg: "RS256" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;
  return {
    provider: new GoogleIdTokenOAuthProvider(clientId, fetcher),
    async token(
      options: {
        audience?: string;
        emailVerified?: boolean;
        expirationTime?: string;
        issuer?: string;
      } = {},
    ) {
      return await new SignJWT({
        email: "alice@example.com",
        email_verified: options.emailVerified ?? true,
        name: "Alice",
      })
        .setProtectedHeader({ alg: "RS256", kid: "google-key" })
        .setIssuer(options.issuer ?? "https://accounts.google.com")
        .setAudience(options.audience ?? clientId)
        .setSubject("google-user-123")
        .setIssuedAt()
        .setExpirationTime(options.expirationTime ?? "5m")
        .sign(privateKey);
    },
  };
}
