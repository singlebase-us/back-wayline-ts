import { describe, expect, it } from "vitest";
import {
  buildPasswordResetToken,
  generatePasswordResetToken,
  hashPasswordResetToken,
  isPasswordResetToken,
  passwordResetRateLimited,
} from "./password-reset";

describe("password reset tokens", () => {
  it("uses 128-bit random tokens, canonical hashes and a fixed 30-minute expiry", async () => {
    const token = generatePasswordResetToken();
    expect(token).toMatch(/^[0-9a-f]{32}$/u);
    expect(generatePasswordResetToken()).not.toBe(token);
    const hash = await hashPasswordResetToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/u);
    expect(await hashPasswordResetToken(token.toUpperCase())).toBe(hash);
    const now = new Date("2026-10-25T08:00:00Z");
    const record = buildPasswordResetToken(
      { id: "reset", hubUserId: "user", tokenHash: hash },
      now,
    );
    expect(record.expiresAt.getTime() - now.getTime()).toBe(1_800_000);
    expect(record).toMatchObject({
      status: "pending",
      deliveryStatus: "queued",
      deliveryAttempts: 0,
    });
    expect(JSON.stringify(record)).not.toContain(token);
  });

  it.each(["", "g".repeat(32), "a".repeat(31), "a".repeat(33), " " + "a".repeat(32)])(
    "rejects malformed token %s",
    (token) => {
      expect(isPasswordResetToken(token)).toBe(false);
    },
  );

  it("honors the exact cooldown and rolling-window boundaries", () => {
    const now = new Date("2026-10-25T08:00:00Z");
    const before = (seconds: number) => new Date(now.getTime() - seconds * 1000);
    expect(passwordResetRateLimited([before(59)], now)).toBe(true);
    expect(passwordResetRateLimited([before(60)], now)).toBe(false);
    expect(passwordResetRateLimited([61, 120, 180, 240, 86399].map(before), now)).toBe(true);
    expect(passwordResetRateLimited([61, 120, 180, 240, 86400].map(before), now)).toBe(false);
  });
});
