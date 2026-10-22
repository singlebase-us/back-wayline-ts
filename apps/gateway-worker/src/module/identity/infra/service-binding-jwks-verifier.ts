import { ActorType, TokenUse } from "@wayline/common/identity";
import {
  createLocalJWKSet,
  decodeProtectedHeader,
  jwtVerify,
  type JSONWebKeySet,
  type JWTVerifyGetKey,
} from "jose";
import type { ServiceBinding } from "../../../platform/cloudflare/bindings";
import type { Principal } from "../domain/identity";
import type { TokenVerifier } from "../domain/token-verifier";

interface Claims {
  sub?: string;
  actor_type?: string;
  token_use?: string;
  azp?: string;
  sid?: string;
  jti?: string;
  iat?: number;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const cliClientId = "wayline-cli";

export class ServiceBindingJwksVerifier implements TokenVerifier {
  private keySet?: JWTVerifyGetKey;
  private keySetExpiresAt = 0;

  constructor(
    private readonly userService: ServiceBinding,
    private readonly options: {
      issuer: string;
      audience: string;
      cacheTtlMs?: number;
      fetchTimeoutMs?: number;
    },
  ) {}

  async verify(token: string): Promise<Principal> {
    const header = decodeProtectedHeader(token);
    if (header.alg !== "RS256" || typeof header.kid !== "string" || header.kid.trim() === "") {
      throw new Error("token must use RS256 and include kid");
    }
    let keySet = await this.getKeySet(false);
    try {
      return await this.verifyWithKeySet(token, keySet);
    } catch (error) {
      keySet = await this.getKeySet(true);
      try {
        return await this.verifyWithKeySet(token, keySet);
      } catch {
        throw error;
      }
    }
  }

  private async verifyWithKeySet(token: string, keySet: JWTVerifyGetKey): Promise<Principal> {
    const result = await jwtVerify<Claims>(token, keySet, {
      algorithms: ["RS256"],
      issuer: this.options.issuer,
      audience: this.options.audience,
      clockTolerance: 30,
      requiredClaims: ["exp", "sub", "actor_type", "token_use"],
    });
    const subject = result.payload.sub;
    const actorType = result.payload.actor_type;
    if (!subject || !uuidPattern.test(subject)) throw new Error("token subject must be a UUID");
    if (actorType !== ActorType.HubUser && actorType !== ActorType.AdminUser) {
      throw new Error("unsupported actor_type");
    }
    if (result.payload.token_use !== TokenUse.Access) {
      throw new Error("unsupported token_use");
    }
    const cli = cliAuthorization(result.payload, actorType);
    return { id: subject, actorType, ...(cli ? { cli } : {}) };
  }

  private async getKeySet(force: boolean): Promise<JWTVerifyGetKey> {
    if (!force && this.keySet && Date.now() < this.keySetExpiresAt) return this.keySet;
    const response = await this.userService.fetch(
      new Request("https://back-wayline-user/.well-known/jwks.json", {
        signal: AbortSignal.timeout(this.options.fetchTimeoutMs ?? 3_000),
      }),
    );
    if (!response.ok) throw new Error(`JWKS request failed with ${response.status}`);
    const body: unknown = await response.json();
    if (!isJsonWebKeySet(body) || body.keys.length === 0 || body.keys.length > 10) {
      throw new Error("JWKS must contain between 1 and 10 keys");
    }
    const jwks = body;
    this.keySet = createLocalJWKSet(jwks);
    this.keySetExpiresAt = Date.now() + (this.options.cacheTtlMs ?? 5 * 60 * 1000);
    return this.keySet;
  }
}

function cliAuthorization(claims: Claims, actorType: ActorType): Principal["cli"] | undefined {
  const values = [claims.azp, claims.sid];
  if (values.every((value) => value === undefined)) return undefined;
  if (
    actorType !== ActorType.HubUser ||
    claims.azp !== cliClientId ||
    !claims.sid ||
    !uuidPattern.test(claims.sid) ||
    !claims.jti ||
    !uuidPattern.test(claims.jti) ||
    !Number.isSafeInteger(claims.iat)
  ) {
    throw new Error("invalid CLI authorization claims");
  }
  return { clientId: claims.azp, sessionId: claims.sid };
}

function isJsonWebKeySet(value: unknown): value is JSONWebKeySet {
  if (typeof value !== "object" || value === null || !("keys" in value)) return false;
  const keys: unknown = value.keys;
  if (!Array.isArray(keys)) return false;
  return keys.every(
    (key: unknown) =>
      typeof key === "object" && key !== null && "kty" in key && typeof key.kty === "string",
  );
}
