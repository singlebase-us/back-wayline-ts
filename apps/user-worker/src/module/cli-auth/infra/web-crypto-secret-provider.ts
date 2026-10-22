import type { CliSecretProvider, ParsedOpaqueToken } from "../domain/secret-provider";

const userCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const secretPattern = /^[A-Za-z0-9_-]{43}$/u;

export class WebCryptoCliSecretProvider implements CliSecretProvider {
  private readonly key: Promise<CryptoKey>;

  constructor(secret: string) {
    const bytes = new TextEncoder().encode(secret);
    if (bytes.byteLength < 32) {
      throw new Error("USER_CLI_TOKEN_HMAC_SECRET must contain at least 32 bytes");
    }
    this.key = crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
    ]);
  }

  createDeviceCode(id: string): string {
    return opaqueToken("wld", id);
  }

  createRefreshToken(id: string): string {
    return opaqueToken("wlr", id);
  }

  createUserCode(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const value = [...bytes].map((byte) => userCodeAlphabet[byte & 31]).join("");
    return `${value.slice(0, 4)}-${value.slice(4)}`;
  }

  parseDeviceCode(value: string): ParsedOpaqueToken | null {
    return parseOpaqueToken(value, "wld");
  }

  parseRefreshToken(value: string): ParsedOpaqueToken | null {
    return parseOpaqueToken(value, "wlr");
  }

  normalizeUserCode(value: string): string | null {
    const normalized = value.trim().toUpperCase().replaceAll("-", "");
    if (
      normalized.length !== 8 ||
      [...normalized].some((char) => !userCodeAlphabet.includes(char))
    ) {
      return null;
    }
    return normalized;
  }

  async hash(value: string): Promise<string> {
    const digest = await crypto.subtle.sign(
      "HMAC",
      await this.key,
      new TextEncoder().encode(value),
    );
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }
}

function opaqueToken(prefix: "wld" | "wlr", id: string): string {
  if (!uuidPattern.test(id)) throw new Error("opaque token id must be a UUID");
  const secret = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  return `${prefix}.${id}.${secret}`;
}

function parseOpaqueToken(value: string, prefix: "wld" | "wlr"): ParsedOpaqueToken | null {
  const parts = value.trim().split(".");
  if (
    parts.length !== 3 ||
    parts[0] !== prefix ||
    !parts[1] ||
    !uuidPattern.test(parts[1]) ||
    !parts[2] ||
    !secretPattern.test(parts[2])
  ) {
    return null;
  }
  return { id: parts[1], token: value.trim() };
}

function base64Url(bytes: Uint8Array): string {
  const binary = [...bytes].map((byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}
