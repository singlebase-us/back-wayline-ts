import type { InvitationEmailMessage } from "../domain/email-delivery";

export interface InvitationEmailCopy {
  subject: string;
  text: string;
  html: string;
}

const fontStack = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

/**
 * 受邀者打开的链接形态由发送侧决定：hub 不知道前端部署在哪，只在配置里拿到 origin。
 */
export function invitationAcceptUrl(inviteBaseUrl: string, token: string): string {
  const base = inviteBaseUrl.trim().replace(/\/+$/u, "");
  return `${base}/invite?token=${encodeURIComponent(token)}`;
}

/**
 * UTC 绝对时间。邮件里的相对时间（“7 天后失效”）在读信的那一刻就已经不成立了。
 */
export function formatEmailExpiry(expiresAt: Date): string {
  const iso = expiresAt.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function renderInvitationEmail(
  message: InvitationEmailMessage,
  inviteBaseUrl: string,
): InvitationEmailCopy {
  const link = invitationAcceptUrl(inviteBaseUrl, message.token);
  const expiry = formatEmailExpiry(message.expiresAt);
  const inviter = message.invitedByName?.trim() ? message.invitedByName.trim() : null;
  const headline = inviter
    ? `${inviter} has invited you to join ${message.organizationName} on Wayline.`
    : `You have been invited to join ${message.organizationName} on Wayline.`;
  const caveat =
    "The link above is the only thing needed to accept, so anyone who opens it can join as a collaborator. If you were not expecting this invitation, ignore this email and nothing will change.";

  return {
    subject: inviter
      ? `${inviter} invited you to join ${message.organizationName} on Wayline`
      : `You are invited to join ${message.organizationName} on Wayline`,
    text: [
      headline,
      "",
      `Organization: ${message.organizationName}`,
      "Your role: Collaborator",
      `This link expires: ${expiry}`,
      "",
      "Accept invitation:",
      link,
      "",
      caveat,
    ].join("\n"),
    html: renderHtml({
      organizationName: escapeHtml(message.organizationName),
      headline: escapeHtml(headline),
      expiry,
      link: escapeHtml(link),
      caveat,
    }),
  };
}

function renderHtml(values: {
  organizationName: string;
  headline: string;
  expiry: string;
  link: string;
  caveat: string;
}): string {
  const paragraph = `margin:0;font:14px/1.6 ${fontStack};color:#3f3f46;`;
  const cell = `padding:11px 14px;font:13px/1.4 ${fontStack};`;
  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    '<body style="margin:0;padding:0;background:#f4f4f5;">',
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f4f4f5;">',
    '<tr><td align="center" style="padding:32px 16px;">',
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;background:#ffffff;border:1px solid #e4e4e7;border-radius:6px;">',
    `<tr><td style="padding:28px 32px 0;">`,
    `<p style="margin:0 0 12px;font:11px/1 ${fontStack};letter-spacing:0.14em;text-transform:uppercase;color:#a1a1aa;">Wayline</p>`,
    `<h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;font-family:${fontStack};font-weight:600;color:#18181b;">Join ${values.organizationName}</h1>`,
    `<p style="${paragraph}">${values.headline}</p>`,
    `</td></tr>`,
    `<tr><td style="padding:22px 32px 0;">`,
    `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#fafafa;border:1px solid #e4e4e7;border-radius:4px;">`,
    `<tr><td style="${cell}color:#71717a;">Organization</td><td align="right" style="${cell}color:#18181b;">${values.organizationName}</td></tr>`,
    `<tr><td style="${cell}color:#71717a;">Your role</td><td align="right" style="${cell}color:#18181b;">Collaborator</td></tr>`,
    `<tr><td style="${cell}color:#71717a;">Link expires</td><td align="right" style="${cell}color:#18181b;">${values.expiry}</td></tr>`,
    `</table>`,
    `</td></tr>`,
    `<tr><td align="center" style="padding:26px 32px 0;">`,
    `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#da5c2c;border-radius:3px;">`,
    `<a href="${values.link}" style="display:inline-block;padding:12px 24px;font:600 14px/1 ${fontStack};color:#ffffff;text-decoration:none;">Accept invitation</a>`,
    `</td></tr></table>`,
    `</td></tr>`,
    `<tr><td style="padding:18px 32px 0;">`,
    `<p style="margin:0;font:12px/1.6 ${fontStack};color:#71717a;word-break:break-all;">`,
    `If the button does not work, copy this link into your browser:<br>`,
    `<a href="${values.link}" style="color:#52525b;">${values.link}</a>`,
    `</p>`,
    `</td></tr>`,
    `<tr><td style="padding:24px 32px 28px;">`,
    `<p style="margin:0;padding-top:16px;border-top:1px solid #e4e4e7;font:12px/1.6 ${fontStack};color:#71717a;">${values.caveat}</p>`,
    `</td></tr>`,
    `</table>`,
    `</td></tr>`,
    `</table>`,
    `</body>`,
    `</html>`,
  ].join("");
}

/**
 * 组织名与发起人展示名都是用户可控内容：不转义就等于允许在邮件正文里注入标签。
 */
function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
