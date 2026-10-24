import { describe, expect, it } from "vitest";
import type { InvitationEmailMessage } from "../domain/email-delivery";
import {
  formatEmailExpiry,
  invitationAcceptUrl,
  renderInvitationEmail,
} from "./invitation-email-template";

const token = "0123456789abcdef0123456789abcdef";
const origin = "https://wayline.example.com";

function message(overrides: Partial<InvitationEmailMessage> = {}): InvitationEmailMessage {
  return {
    organizationName: "Acme Robotics",
    recipientEmail: "alex@corp.com",
    invitedByName: "ada.lovelace",
    token,
    expiresAt: new Date("2026-11-01T08:12:34.567Z"),
    ...overrides,
  };
}

describe("invitation email template", () => {
  it("builds the acceptance link from the configured origin", () => {
    expect(invitationAcceptUrl(`${origin}/`, token)).toBe(`${origin}/invite?token=${token}`);
    const copy = renderInvitationEmail(message(), origin);
    expect(copy.html).toContain(`href="${origin}/invite?token=${token}"`);
    expect(copy.text).toContain(`${origin}/invite?token=${token}`);
  });

  it("keeps the raw token out of visible copy and the subject", () => {
    const copy = renderInvitationEmail(message(), origin);
    const linklessHtml = copy.html.replaceAll(`${origin}/invite?token=${token}`, "LINK");
    expect(copy.subject).not.toContain(token);
    expect(linklessHtml).not.toContain(token);
    expect(copy.text.replaceAll(`${origin}/invite?token=${token}`, "LINK")).not.toContain(token);
  });

  it("escapes user-controlled names instead of emitting markup", () => {
    const copy = renderInvitationEmail(
      message({
        organizationName: 'Acme <script>alert("xss")</script>',
        invitedByName: "Ada & Sons",
      }),
      origin,
    );
    expect(copy.html).not.toContain("<script>alert");
    expect(copy.html).toContain("Acme &lt;script&gt;");
    expect(copy.html).toContain("Ada &amp; Sons has invited you");
    expect(copy.subject).toContain('Acme <script>alert("xss")</script>');
    expect(copy.text).toContain("Ada & Sons");
  });

  it("states expiry as an absolute UTC instant and survives a missing display name", () => {
    expect(formatEmailExpiry(new Date("2026-11-01T08:12:34.567Z"))).toBe("2026-11-01 08:12 UTC");
    const copy = renderInvitationEmail(message({ invitedByName: null }), origin);
    expect(copy.text).toContain("You have been invited to join Acme Robotics on Wayline.");
    expect(copy.text).not.toContain("null");
    expect(copy.html).toContain('Link expires</td><td align="right"');
    expect(copy.html).toContain("2026-11-01 08:12 UTC");
  });
});
