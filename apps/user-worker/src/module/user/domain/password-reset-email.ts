export interface PasswordResetEmailMessage {
  recipientEmail: string;
  /** 收件人的展示名（username），正文用于称呼；不含任何凭据。 */
  recipientName: string;
  /** 明文 token：仅存在于邮件正文与用户浏览器，绝不落库。 */
  token: string;
  expiresAt: Date;
}

export type PasswordResetDeliveryResult = "sent" | "failed";

/**
 * 重置邮件投递端口。投递地址只决定送达对象，不构成授权：谁能出示链接里的 token 谁就能改密码。
 */
export interface PasswordResetEmailSender {
  deliver(message: PasswordResetEmailMessage): Promise<PasswordResetDeliveryResult>;
}
