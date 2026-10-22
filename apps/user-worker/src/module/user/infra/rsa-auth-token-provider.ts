import { ActorType, TokenUse } from "@wayline/common/identity";
import {
  createLocalJWKSet,
  errors,
  exportJWK,
  importPKCS8,
  jwtVerify,
  SignJWT,
  type JWTVerifyGetKey,
} from "jose";
import type { JsonWebKey, JwksProvider } from "../app/dto";
import type {
  AuthTokenProvider,
  CliAccessGrant,
  IssuedToken,
  RefreshTokenPrincipal,
} from "../domain/auth-token-provider";

interface TokenProviderOptions {
  privateKeyPem: string;
  kid: string;
  issuer: string;
  accessAudience: string;
  refreshAudience: string;
  accessTtlSeconds: number;
  hubRefreshTtlSeconds: number;
  adminRefreshTtlSeconds: number;
  cliAccessTtlSeconds: number;
}

interface TokenClaims {
  actor_type?: string;
  token_use?: string;
  azp?: string;
  sid?: string;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export class RsaAuthTokenProvider implements AuthTokenProvider, JwksProvider {
  private readonly key: Promise<CryptoKey>;
  private readonly publicJwks: Promise<{ keys: JsonWebKey[] }>;
  private readonly verificationKeySet: Promise<JWTVerifyGetKey>;

  constructor(private readonly options: TokenProviderOptions) {
    this.key = importPKCS8(normalizePrivateKey(options.privateKeyPem), "RS256", {
      extractable: true,
    });
    this.publicJwks = this.createPublicJwks();
    this.verificationKeySet = this.publicJwks.then((jwks) => createLocalJWKSet(jwks));
  }

  async issueAccess(subject: string, actorType: ActorType): Promise<IssuedToken> {
    return await this.issue(
      subject,
      actorType,
      TokenUse.Access,
      this.options.accessAudience,
      this.options.accessTtlSeconds,
    );
  }

  async issueCliAccess(subject: string, grant: CliAccessGrant): Promise<IssuedToken> {
    return await this.issue(
      subject,
      ActorType.HubUser,
      TokenUse.Access,
      this.options.accessAudience,
      this.options.cliAccessTtlSeconds,
      {
        azp: grant.clientId,
        sid: grant.sessionId,
      },
    );
  }

  async issueRefresh(subject: string, actorType: ActorType): Promise<IssuedToken> {
    const expiresIn =
      actorType === ActorType.AdminUser
        ? this.options.adminRefreshTtlSeconds
        : this.options.hubRefreshTtlSeconds;
    return await this.issue(
      subject,
      actorType,
      TokenUse.Refresh,
      this.options.refreshAudience,
      expiresIn,
    );
  }

  async verifyRefresh(token: string): Promise<RefreshTokenPrincipal | null> {
    try {
      const result = await jwtVerify<TokenClaims>(token, await this.verificationKeySet, {
        algorithms: ["RS256"],
        issuer: this.options.issuer,
        audience: this.options.refreshAudience,
        clockTolerance: 30,
        requiredClaims: ["exp", "sub", "jti", "actor_type", "token_use"],
      });
      const subject = result.payload.sub;
      const tokenId = result.payload.jti;
      const expiresAt = result.payload.exp;
      const actorType = result.payload.actor_type;
      if (
        !subject ||
        !uuidPattern.test(subject) ||
        !tokenId ||
        !expiresAt ||
        result.payload.token_use !== TokenUse.Refresh ||
        (actorType !== ActorType.HubUser && actorType !== ActorType.AdminUser)
      ) {
        return null;
      }
      return { subject, actorType, tokenId, expiresAt: new Date(expiresAt * 1000) };
    } catch (error) {
      if (error instanceof errors.JOSEError) return null;
      throw error;
    }
  }

  async jwks(): Promise<{ keys: JsonWebKey[] }> {
    return await this.publicJwks;
  }

  private async issue(
    subject: string,
    actorType: ActorType,
    tokenUse: TokenUse,
    audience: string,
    expiresIn: number,
    claims: Pick<TokenClaims, "azp" | "sid"> = {},
  ): Promise<IssuedToken> {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ actor_type: actorType, token_use: tokenUse, ...claims })
      .setProtectedHeader({ alg: "RS256", kid: this.options.kid })
      .setSubject(subject)
      .setIssuer(this.options.issuer)
      .setAudience(audience)
      .setJti(crypto.randomUUID())
      .setIssuedAt(now)
      .setExpirationTime(now + expiresIn)
      .sign(await this.key);
    return { token, expiresIn };
  }

  private async createPublicJwks(): Promise<{ keys: JsonWebKey[] }> {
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
