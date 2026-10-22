import { ActorType, TokenUse } from "@wayline/common/identity";
import { MockFetcher } from "@wayline/testing";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { ServiceBindingJwksVerifier } from "./service-binding-jwks-verifier";

describe("gateway JWKS verification", () => {
  it("verifies a valid RS256 user token from the JWKS adapter", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256", {
      modulusLength: 2048,
      extractable: true,
    });
    const publicJwk = {
      ...(await exportJWK(publicKey)),
      kid: "integration-key",
      alg: "RS256",
      use: "sig",
    };
    const token = await new SignJWT({
      actor_type: ActorType.HubUser,
      token_use: TokenUse.Access,
    })
      .setProtectedHeader({ alg: "RS256", kid: "integration-key" })
      .setSubject("9f723f10-b43b-4a79-9a22-97c1de38cf27")
      .setIssuer("wayline")
      .setAudience("wayline-api")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(privateKey);
    const verifier = new ServiceBindingJwksVerifier(
      new MockFetcher(() => Response.json({ keys: [publicJwk] })),
      { issuer: "wayline", audience: "wayline-api" },
    );

    await expect(verifier.verify(token)).resolves.toEqual({
      id: "9f723f10-b43b-4a79-9a22-97c1de38cf27",
      actorType: ActorType.HubUser,
    });
  });

  it("rejects a refresh token even when signed by the trusted key", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256", {
      modulusLength: 2048,
      extractable: true,
    });
    const publicJwk = {
      ...(await exportJWK(publicKey)),
      kid: "integration-key",
      alg: "RS256",
      use: "sig",
    };
    const token = await new SignJWT({
      actor_type: ActorType.HubUser,
      token_use: TokenUse.Refresh,
    })
      .setProtectedHeader({ alg: "RS256", kid: "integration-key" })
      .setSubject("9f723f10-b43b-4a79-9a22-97c1de38cf27")
      .setIssuer("wayline")
      .setAudience("wayline-api")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(privateKey);
    const verifier = new ServiceBindingJwksVerifier(
      new MockFetcher(() => Response.json({ keys: [publicJwk] })),
      { issuer: "wayline", audience: "wayline-api" },
    );

    await expect(verifier.verify(token)).rejects.toThrow();
  });

  it("accepts complete CLI claims and rejects partial or unknown authorization claims", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256", {
      modulusLength: 2048,
      extractable: true,
    });
    const publicJwk = {
      ...(await exportJWK(publicKey)),
      kid: "integration-key",
      alg: "RS256",
      use: "sig",
    };
    const verifier = new ServiceBindingJwksVerifier(
      new MockFetcher(() => Response.json({ keys: [publicJwk] })),
      { issuer: "wayline", audience: "wayline-api" },
    );
    const claims = {
      actor_type: ActorType.HubUser,
      token_use: TokenUse.Access,
      azp: "wayline-cli",
      sid: "3a372ce7-8b2a-4074-bc85-67c66d261f62",
    };
    const sign = async (overrides: Record<string, unknown>) =>
      await new SignJWT({ ...claims, ...overrides })
        .setProtectedHeader({ alg: "RS256", kid: "integration-key" })
        .setSubject("9f723f10-b43b-4a79-9a22-97c1de38cf27")
        .setIssuer("wayline")
        .setAudience("wayline-api")
        .setJti("18d72fbd-9c9a-4660-8848-cc42efaad510")
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(privateKey);

    await expect(verifier.verify(await sign({}))).resolves.toEqual({
      id: "9f723f10-b43b-4a79-9a22-97c1de38cf27",
      actorType: ActorType.HubUser,
      cli: {
        clientId: "wayline-cli",
        sessionId: "3a372ce7-8b2a-4074-bc85-67c66d261f62",
      },
    });
    await expect(verifier.verify(await sign({ sid: undefined }))).rejects.toThrow(
      "invalid CLI authorization claims",
    );
    await expect(verifier.verify(await sign({ azp: "unknown-cli" }))).rejects.toThrow(
      "invalid CLI authorization claims",
    );
  });
});
