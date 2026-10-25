import { ResendEmailClient, type EmailTransport } from "@wayline/common/email";
import type { PasswordResetEmailSender } from "../domain/password-reset-email";
import { renderPasswordResetEmail } from "./password-reset-email-template";

export interface PasswordResetEmailConfiguration {
  apiKey: string | undefined;
  fromEmail: string | undefined;
  baseUrl: string | undefined;
}

export function createPasswordResetEmailSender(
  transport: EmailTransport,
  configuration: PasswordResetEmailConfiguration,
): PasswordResetEmailSender | undefined {
  const [apiKey, fromEmail, baseUrl] = [
    configuration.apiKey,
    configuration.fromEmail,
    configuration.baseUrl,
  ].map((value) => value?.trim() ?? "");
  if (!apiKey && !fromEmail && !baseUrl) return undefined;
  if (!apiKey || !fromEmail || !baseUrl)
    throw new Error(
      "USER_RESEND_API_KEY, USER_RESEND_FROM_EMAIL and USER_RESET_BASE_URL must be configured together",
    );
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error("USER_RESET_BASE_URL must be an http or https origin");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error("USER_RESET_BASE_URL must be an http or https origin");
  }
  const client = new ResendEmailClient(transport, { apiKey, fromEmail });
  return {
    async deliver(message) {
      const copy = renderPasswordResetEmail(message, url.origin);
      return await client.deliver({ to: message.recipientEmail, ...copy });
    },
  };
}
