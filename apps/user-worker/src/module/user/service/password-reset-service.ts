import type { ForgotPasswordRequest, ResetPasswordRequest } from "../app/password-reset-dto";
import { userErrors } from "../domain/error";
import type { PasswordHasher } from "../domain/password-hasher";
import type { PasswordValidator } from "../domain/password-validator";
import type { PasswordResetEmailSender } from "../domain/password-reset-email";
import {
  generatePasswordResetToken,
  hashPasswordResetToken,
  isPasswordResetToken,
  passwordResetRateLimited,
  passwordResetWindowSeconds,
} from "../domain/password-reset";
import type { UserRepository } from "../domain/repository";
import { defaultHubRefreshTtlSeconds } from "../domain/session-watermark";

export class PasswordResetService {
  constructor(
    private readonly users: UserRepository,
    private readonly hasher: PasswordHasher,
    private readonly validator: PasswordValidator,
    private readonly sender?: PasswordResetEmailSender,
    private readonly refreshTtlSeconds = defaultHubRefreshTtlSeconds,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async forgot(request: ForgotPasswordRequest): Promise<{ accepted: true }> {
    const email = request.email.trim().toLowerCase();
    if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email))
      throw userErrors.invalidInput;
    if (!this.sender) throw userErrors.passwordResetUnavailable;
    const user = await this.users.findHubUserByEmail(email);
    if (!user || user.isDeleted || user.status !== "active" || !user.passwordHash)
      return { accepted: true };
    const now = this.now();
    const requests = await this.users.findPasswordResetRequestsSince(
      user.id,
      new Date(now.getTime() - passwordResetWindowSeconds * 1000),
    );
    if (passwordResetRateLimited(requests, now)) throw userErrors.passwordResetTooSoon;
    const token = generatePasswordResetToken();
    const result = await this.users.createPasswordReset(
      user.id,
      email,
      await hashPasswordResetToken(token),
    );
    if (result.outcome === "limited") throw userErrors.passwordResetTooSoon;
    if (result.outcome !== "created") return { accepted: true };
    let delivery: "sent" | "failed" = "failed";
    try {
      delivery = await this.sender.deliver({
        recipientEmail: email,
        recipientName: user.username,
        token,
        expiresAt: result.token.expiresAt,
      });
    } catch {
      // 适配器之外的投递异常也不能泄露账号存在性或回滚已提交的申请。
    }
    await this.users.recordPasswordResetDelivery(result.token.id, delivery, this.now());
    return { accepted: true };
  }

  async reset(request: ResetPasswordRequest): Promise<{ reset: true }> {
    if (!isPasswordResetToken(request.token)) throw userErrors.invalidResetToken;
    if (!this.validator.isValid(request.password)) throw userErrors.invalidInput;
    const hash = await hashPasswordResetToken(request.token);
    // 廉价预检避免对随机 token 做 bcrypt；事务内仍须重新校验。
    if (!(await this.users.findUsablePasswordReset(hash, this.now())))
      throw userErrors.invalidResetToken;
    const passwordHash = await this.hasher.hash(request.password);
    if (!(await this.users.consumePasswordReset(hash, passwordHash, this.refreshTtlSeconds)))
      throw userErrors.invalidResetToken;
    return { reset: true };
  }
}
