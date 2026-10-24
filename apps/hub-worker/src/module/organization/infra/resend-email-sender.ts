import type {
  InvitationDeliveryResult,
  InvitationEmailMessage,
  InvitationEmailSender,
} from "../domain/email-delivery";
import { renderInvitationEmail } from "./invitation-email-template";

export interface ResendEmailTransport {
  fetch(request: Request): Promise<Response>;
}

export interface ResendEmailSenderConfiguration {
  apiKey: string | undefined;
  fromEmail: string | undefined;
  /** 前端 origin，用于拼受邀者打开的链接。 */
  inviteBaseUrl: string | undefined;
  apiUrl?: string | undefined;
  timeoutMs?: number | undefined;
}

const resendApiUrl = "https://api.resend.com/emails";
const deliveryTimeoutMs = 5_000;

/**
 * 三项必须一起配置：只有 key 没有发件地址，或只有地址没有链接 origin，都拼不出一封能用的邮件。
 * 未配置时返回 undefined，邀请退回「只复制链接」的分发方式，`delivery_status` 保持 `queued`。
 */
export function createResendEmailSender(
  transport: ResendEmailTransport,
  configuration: ResendEmailSenderConfiguration,
): ResendEmailSender | undefined {
  const values = [
    trim(configuration.apiKey),
    trim(configuration.fromEmail),
    trim(configuration.inviteBaseUrl),
  ] as const;
  if (values.every((value) => value === "")) return undefined;
  if (!values.every((value) => value !== "")) {
    throw new Error(
      "HUB_RESEND_API_KEY, HUB_RESEND_FROM_EMAIL and HUB_INVITE_BASE_URL must be configured together",
    );
  }
  return new ResendEmailSender(transport, {
    apiKey: values[0],
    fromEmail: values[1],
    inviteBaseUrl: values[2],
    ...(configuration.apiUrl ? { apiUrl: configuration.apiUrl } : {}),
    ...(configuration.timeoutMs ? { timeoutMs: configuration.timeoutMs } : {}),
  });
}

/**
 * 邀请邮件投递。投递地址只决定送达对象，不构成授权：谁能出示链接里的 token 谁就能接受。
 *
 * 失败绝不抛出：邀请记录与邮件不共享事务边界，发信失败只把 `delivery_status` 记为 `failed`，
 * 由发起人手动重发。API 密钥与明文 token 都不进日志，也不进错误信息。
 */
export class ResendEmailSender implements InvitationEmailSender {
  private readonly apiUrl: string;
  private readonly timeoutMs: number;

  constructor(
    private readonly transport: ResendEmailTransport,
    private readonly options: {
      apiKey: string;
      fromEmail: string;
      inviteBaseUrl: string;
      apiUrl?: string;
      timeoutMs?: number;
    },
  ) {
    this.apiUrl = options.apiUrl ?? resendApiUrl;
    this.timeoutMs = options.timeoutMs ?? deliveryTimeoutMs;
  }

  async deliver(message: InvitationEmailMessage): Promise<InvitationDeliveryResult> {
    const copy = renderInvitationEmail(message, this.options.inviteBaseUrl);
    try {
      const response = await this.transport.fetch(
        new Request(this.apiUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.options.apiKey}`,
          },
          body: JSON.stringify({
            from: this.options.fromEmail,
            to: message.recipientEmail,
            subject: copy.subject,
            html: copy.html,
            text: copy.text,
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        }),
      );
      return response.ok ? "sent" : "failed";
    } catch {
      return "failed";
    }
  }
}

function trim(value: string | undefined): string {
  return value?.trim() ?? "";
}
