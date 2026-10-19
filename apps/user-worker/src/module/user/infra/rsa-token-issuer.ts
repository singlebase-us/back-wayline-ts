import type { ActorType } from "@wayline/common/identity";
import { exportJWK, importPKCS8, SignJWT } from "jose";
import type { JsonWebKey, JwksProvider } from "../app/dto";
import type { TokenIssuer } from "../domain/token-issuer";

export class RsaTokenIssuer implements TokenIssuer, JwksProvider {
  readonly key: Promise<CryptoKey>;

  constructor(
    private readonly options: {
      privateKeyPem: string;
      kid: string;
      issuer: string;
      audience: string;
      ttlSeconds: number;
    },
  ) {
    this.key = importPKCS8(normalizePrivateKey(options.privateKeyPem), "RS256", {
      extractable: true,
    });
  }

  async issue(
    subject: string,
    actorType: ActorType,
  ): Promise<{ token: string; expiresIn: number }> {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ actor_type: actorType })
      .setProtectedHeader({ alg: "RS256", kid: this.options.kid })
      .setSubject(subject)
      .setIssuer(this.options.issuer)
      .setAudience(this.options.audience)
      .setIssuedAt(now)
      .setExpirationTime(now + this.options.ttlSeconds)
      .sign(await this.key);
    return { token, expiresIn: this.options.ttlSeconds };
  }

  async jwks(): Promise<{ keys: JsonWebKey[] }> {
    const privateJwk = await exportJWK(await this.key);
    if (privateJwk.kty !== "RSA" || !privateJwk.n || !privateJwk.e) {
      throw new Error("JWT private key did not produce an RSA public JWK");
    }
    return {
      keys: [
        {
          kty: privateJwk.kty,
          n: privateJwk.n,
          e: privateJwk.e,
          use: "sig",
          alg: "RS256",
          kid: this.options.kid,
        },
      ],
    };
  }
}

function normalizePrivateKey(input: string): string {
  const value = input.trim();
  if (value.includes("-----BEGIN")) return value;
  try {
    const decoded = atob(value);
    if (decoded.includes("-----BEGIN")) return decoded;
  } catch {
    // importPKCS8 returns the authoritative validation error.
  }
  return value;
}
