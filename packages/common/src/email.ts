export interface EmailMessage {
  /** 单个收件人，`ResendEmailClient` 一次只投递一个人。 */
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type EmailDeliveryResult = "sent" | "failed";

export interface EmailTransport {
  fetch(request: Request): Promise<Response>;
}

export interface ResendEmailClientOptions {
  apiKey: string;
  fromEmail: string;
  apiUrl?: string;
  timeoutMs?: number;
}

const resendApiUrl = "https://api.resend.com/emails";
const deliveryTimeoutMs = 5_000;

/**
 * Resend HTTP 投递适配层。失败绝不抛出，一律收敛为 `failed`：调用方与邮件不共享事务边界，
 * 由调用方自行记录投递状态。API 密钥不进日志，也不进错误信息。
 */
export class ResendEmailClient {
  private readonly apiUrl: string;
  private readonly timeoutMs: number;

  constructor(
    private readonly transport: EmailTransport,
    private readonly options: ResendEmailClientOptions,
  ) {
    this.apiUrl = options.apiUrl ?? resendApiUrl;
    this.timeoutMs = options.timeoutMs ?? deliveryTimeoutMs;
  }

  async deliver(message: EmailMessage): Promise<EmailDeliveryResult> {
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
            to: message.to,
            subject: message.subject,
            html: message.html,
            text: message.text,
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
