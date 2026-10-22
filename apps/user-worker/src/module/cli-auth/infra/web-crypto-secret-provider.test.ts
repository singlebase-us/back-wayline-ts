import { describe, expect, it } from "vitest";
import { WebCryptoCliSecretProvider } from "./web-crypto-secret-provider";

const id = "3a372ce7-8b2a-4074-bc85-67c66d261f62";

describe("WebCryptoCliSecretProvider", () => {
  it("creates parseable high-entropy opaque tokens and stores only stable HMAC values", async () => {
    const provider = new WebCryptoCliSecretProvider("a-development-secret-with-at-least-32-bytes");
    const deviceCode = provider.createDeviceCode(id);
    const refreshToken = provider.createRefreshToken(id);

    expect(provider.parseDeviceCode(deviceCode)).toEqual({ id, token: deviceCode });
    expect(provider.parseRefreshToken(refreshToken)).toEqual({ id, token: refreshToken });
    expect(provider.parseRefreshToken(deviceCode)).toBeNull();
    expect(await provider.hash(deviceCode)).toMatch(/^[a-f0-9]{64}$/u);
    expect(await provider.hash(deviceCode)).not.toBe(await provider.hash(refreshToken));
  });

  it("normalizes human user codes without accepting ambiguous characters", () => {
    const provider = new WebCryptoCliSecretProvider("a-development-secret-with-at-least-32-bytes");
    const code = provider.createUserCode();

    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/u);
    expect(provider.normalizeUserCode(code.toLowerCase())).toBe(code.replace("-", ""));
    expect(provider.normalizeUserCode("IIII-0000")).toBeNull();
  });
});
