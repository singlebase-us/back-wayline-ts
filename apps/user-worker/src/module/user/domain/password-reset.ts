import type { PasswordResetDeliveryStatus, PasswordResetStatus } from "./user";

/** 重置链接有效期：半小时（需求约束）。 */
export const passwordResetTtlSeconds = 1800;
export const passwordResetCooldownSeconds = 60;
export const passwordResetWindowSeconds = 86_400;
export const passwordResetWindowLimit = 5;
export const passwordResetTokenByteLength = 16;

export interface PasswordResetTokenRecord {
  id: string;
  hubUserId: string;
  tokenHash: string;
  status: PasswordResetStatus;
  expiresAt: Date;
  consumedAt: Date | null;
  deliveryStatus: PasswordResetDeliveryStatus;
  deliveryAttempts: number;
  createdAt: Date;
  updatedAt: Date;
}

export function generatePasswordResetToken(): string {
  const bytes = new Uint8Array(passwordResetTokenByteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function hashPasswordResetToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token.toLowerCase()),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function passwordResetExpiresAt(now: Date): Date {
  return new Date(now.getTime() + passwordResetTtlSeconds * 1000);
}

export function buildPasswordResetToken(
  input: { id: string; hubUserId: string; tokenHash: string },
  now: Date,
): PasswordResetTokenRecord {
  return {
    id: input.id,
    hubUserId: input.hubUserId,
    tokenHash: input.tokenHash,
    status: "pending",
    expiresAt: passwordResetExpiresAt(now),
    consumedAt: null,
    deliveryStatus: "queued",
    deliveryAttempts: 0,
    createdAt: now,
    updatedAt: now,
  };
}

/** 明文重置 token 只接受 32 位十六进制；其余一律视为非法输入。 */
export function isPasswordResetToken(token: string): boolean {
  return /^[0-9a-f]{32}$/iu.test(token);
}

export function passwordResetRateLimited(requests: readonly Date[], now: Date): boolean {
  const recent = requests.filter(
    (at) => at.getTime() > now.getTime() - passwordResetWindowSeconds * 1000,
  );
  return (
    recent.length >= passwordResetWindowLimit ||
    recent.some((at) => at.getTime() > now.getTime() - passwordResetCooldownSeconds * 1000)
  );
}
