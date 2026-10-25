import { describe, expect, it } from "vitest";
import { renderPasswordResetEmail } from "./password-reset-email-template";

describe("password reset email", () => {
  it("escapes names and includes the single-use link, expiry and ignore notice", () => {
    const token = "a".repeat(32);
    const copy = renderPasswordResetEmail(
      {
        recipientEmail: "alice@example.com",
        recipientName: '<script>"Alice"</script>',
        token,
        expiresAt: new Date("2026-10-25T08:30:00Z"),
      },
      "https://app.example.com",
    );
    expect(copy.html).not.toContain("<script>");
    expect(copy.html).toContain("&lt;script&gt;&quot;Alice&quot;&lt;/script&gt;");
    for (const content of [copy.text, copy.html]) {
      expect(content).toContain(`https://app.example.com/reset-password?token=${token}`);
      expect(content).toContain("30 minutes");
      expect(content).toContain("only be used once");
      expect(content).toContain("2026-10-25 08:30:00 UTC");
      expect(content).toContain("ignore this email");
    }
  });
});
