export interface InvitationEmailMessage {
  organizationName: string;
  recipientEmail: string;
  /**
   * 发起人在组织里的展示名；跨服务读不到时为 null，正文退化成不带名字的写法。
   * 绝不降级成内部 Hub User id。
   */
  invitedByName: string | null;
  /** 明文 token：仅存在于邮件正文与受邀者浏览器，绝不落库。 */
  token: string;
  expiresAt: Date;
}

export type InvitationDeliveryResult = "sent" | "failed";

/**
 * 邀请邮件投递端口。投递地址只决定送达对象，不构成授权：谁能出示 token 谁就能接受。
 */
export interface InvitationEmailSender {
  deliver(message: InvitationEmailMessage): Promise<InvitationDeliveryResult>;
}
