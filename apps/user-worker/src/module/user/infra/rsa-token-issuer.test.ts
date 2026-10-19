import { ActorType } from "@wayline/common/identity";
import { createLocalJWKSet, exportPKCS8, generateKeyPair, jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import { RsaTokenIssuer } from "./rsa-token-issuer";

describe("RsaTokenIssuer", () => {
  it("issues a token verifiable by its public JWKS", async () => {
    const { privateKey } = await generateKeyPair("RS256", {
      modulusLength: 2048,
      extractable: true,
    });
    const issuer = new RsaTokenIssuer({
      privateKeyPem: await exportPKCS8(privateKey),
      kid: "user-key",
      issuer: "wayline",
      audience: "wayline-api",
      ttlSeconds: 3600,
    });
    const issued = await issuer.issue("9f723f10-b43b-4a79-9a22-97c1de38cf27", ActorType.HubUser);
    const result = await jwtVerify(issued.token, createLocalJWKSet(await issuer.jwks()), {
      issuer: "wayline",
      audience: "wayline-api",
      algorithms: ["RS256"],
    });

    expect(result.payload).toMatchObject({
      sub: "9f723f10-b43b-4a79-9a22-97c1de38cf27",
      actor_type: "user",
    });
    expect(issued.expiresIn).toBe(3600);
  });
});
