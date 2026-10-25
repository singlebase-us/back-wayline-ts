import type { PasswordResetEmailMessage } from "../domain/password-reset-email";

export function renderPasswordResetEmail(message: PasswordResetEmailMessage, baseUrl: string) {
  const url = new URL("/reset-password", baseUrl);
  url.searchParams.set("token", message.token);
  const link = url.toString();
  const expires = message.expiresAt.toISOString().replace("T", " ").replace(".000Z", " UTC");
  return {
    subject: "Reset your Wayline password",
    text: `Hi ${message.recipientName},\n\nReset your Wayline password:\n${link}\n\nThis link is valid for 30 minutes and can only be used once. It expires at ${expires}.\nIf you did not request this reset, ignore this email. Your password will stay unchanged.`,
    html: `<!doctype html><html><body><p>Hi ${escapeHtml(message.recipientName)},</p><p>Use the link below to reset your Wayline password.</p><p><a href="${escapeHtml(link)}">Reset password</a></p><p>This link is valid for 30 minutes and can only be used once. It expires at ${escapeHtml(expires)}.</p><p>If you did not request this reset, ignore this email. Your password will stay unchanged.</p></body></html>`,
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
