/* eslint-disable @typescript-eslint/unbound-method -- mocked ports */
import { describe, expect, it, vi } from "vitest";
import { mockPort } from "@wayline/testing";
import type { UserRepository } from "../domain/repository";
import type { User } from "../domain/user";
import type { PasswordHasher } from "../domain/password-hasher";
import type { PasswordResetEmailSender } from "../domain/password-reset-email";
import { buildPasswordResetToken, hashPasswordResetToken } from "../domain/password-reset";
import { userErrors } from "../domain/error";
import { passwordLength } from "../domain/password-validator";
import { PasswordResetService } from "./password-reset-service";

const now = new Date("2026-10-25T08:00:00Z");
const token = "abcdef0123456789abcdef0123456789";
const user: User = {
  id: crypto.randomUUID(),
  username: "Alice",
  email: "alice@example.com",
  passwordHash: "old-hash",
  status: "active",
  isDeleted: false,
  avatarUri: null,
  contactInfo: {},
  lastLoginAt: null,
  lastLoginIp: null,
  createdAt: now,
  updatedAt: now,
};
const record = buildPasswordResetToken(
  { id: crypto.randomUUID(), hubUserId: user.id, tokenHash: "a".repeat(64) },
  now,
);

function fixture(senderConfigured = true) {
  const users = mockPort<UserRepository>({
    findHubUserByEmail: vi.fn(async () => user),
    findPasswordResetRequestsSince: vi.fn(async () => []),
    createPasswordReset: vi.fn(async () => ({ outcome: "created" as const, token: record })),
    findUsablePasswordReset: vi.fn(async () => record),
    consumePasswordReset: vi.fn(async () => true),
  });
  const sender = mockPort<PasswordResetEmailSender>({
    deliver: vi.fn(async () => "sent" as const),
  });
  const hasher = mockPort<PasswordHasher>({ hash: vi.fn(async () => "new-hash") });
  const service = new PasswordResetService(
    users,
    hasher,
    {
      isValid: (password) =>
        password.length >= passwordLength.min && password.length <= passwordLength.max,
    },
    senderConfigured ? sender : undefined,
    2592000,
    () => now,
  );
  return { users, sender, hasher, service };
}

describe("password reset service", () => {
  it("normalizes email, persists only a hash and sends only after creation", async () => {
    const { service, users, sender } = fixture();
    await expect(service.forgot({ email: " Alice@Example.COM " })).resolves.toEqual({
      accepted: true,
    });
    expect(users.findHubUserByEmail).toHaveBeenCalledWith(user.email);
    const message = vi.mocked(sender.deliver).mock.calls[0]![0];
    expect(message.token).toMatch(/^[0-9a-f]{32}$/u);
    expect(users.createPasswordReset).toHaveBeenCalledWith(
      user.id,
      user.email,
      await hashPasswordResetToken(message.token),
    );
    expect(vi.mocked(users.createPasswordReset).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(sender.deliver).mock.invocationCallOrder[0]!,
    );
    expect(users.recordPasswordResetDelivery).toHaveBeenCalledWith(record.id, "sent", now);
  });

  it.each([
    null,
    { ...user, passwordHash: null },
    { ...user, status: "disabled" as const },
    { ...user, isDeleted: true },
  ])("silently accepts an ineligible account", async (account) => {
    const { service, users, sender } = fixture();
    vi.mocked(users.findHubUserByEmail).mockResolvedValue(account);
    await expect(service.forgot({ email: user.email })).resolves.toEqual({ accepted: true });
    expect(users.createPasswordReset).not.toHaveBeenCalled();
    expect(sender.deliver).not.toHaveBeenCalled();
  });

  it("requires configured email delivery before looking up the account", async () => {
    const { service, users } = fixture(false);
    await expect(service.forgot({ email: user.email })).rejects.toBe(
      userErrors.passwordResetUnavailable,
    );
    expect(users.findHubUserByEmail).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "retains the request when email delivery fails (throws=%s)",
    async (throws) => {
      const { service, sender, users } = fixture();
      if (throws) vi.mocked(sender.deliver).mockRejectedValue(userErrors.passwordResetUnavailable);
      else vi.mocked(sender.deliver).mockResolvedValue("failed");
      await expect(service.forgot({ email: user.email })).resolves.toEqual({ accepted: true });
      expect(users.recordPasswordResetDelivery).toHaveBeenCalledWith(record.id, "failed", now);
    },
  );

  it("enforces both the precheck and the transaction's rate-limit result", async () => {
    const { service, users, sender } = fixture();
    vi.mocked(users.findPasswordResetRequestsSince).mockResolvedValue([now]);
    await expect(service.forgot({ email: user.email })).rejects.toBe(
      userErrors.passwordResetTooSoon,
    );
    expect(users.createPasswordReset).not.toHaveBeenCalled();
    vi.mocked(users.findPasswordResetRequestsSince).mockResolvedValue([]);
    vi.mocked(users.createPasswordReset).mockResolvedValue({ outcome: "limited" });
    await expect(service.forgot({ email: user.email })).rejects.toBe(
      userErrors.passwordResetTooSoon,
    );
    expect(sender.deliver).not.toHaveBeenCalled();
  });

  it("rejects malformed or unusable tokens before hashing the password", async () => {
    const { service, users, hasher } = fixture();
    await expect(service.reset({ token: "bad", password: "valid-password" })).rejects.toBe(
      userErrors.invalidResetToken,
    );
    expect(users.findUsablePasswordReset).not.toHaveBeenCalled();
    vi.mocked(users.findUsablePasswordReset).mockResolvedValue(null);
    await expect(service.reset({ token, password: "valid-password" })).rejects.toBe(
      userErrors.invalidResetToken,
    );
    expect(hasher.hash).not.toHaveBeenCalled();
  });

  it("uses the existing password policy and atomically consumes canonical tokens", async () => {
    const { service, users, hasher } = fixture(false);
    await expect(service.reset({ token, password: "1234" })).rejects.toBe(userErrors.invalidInput);
    expect(hasher.hash).not.toHaveBeenCalled();
    await expect(
      service.reset({ token: token.toUpperCase(), password: "new-password" }),
    ).resolves.toEqual({ reset: true });
    expect(users.consumePasswordReset).toHaveBeenCalledWith(
      await hashPasswordResetToken(token),
      "new-hash",
      2592000,
    );
    vi.mocked(users.consumePasswordReset).mockResolvedValue(false);
    await expect(service.reset({ token, password: "new-password" })).rejects.toBe(
      userErrors.invalidResetToken,
    );
  });
});
