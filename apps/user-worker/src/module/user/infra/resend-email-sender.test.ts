import { describe, expect, it } from "vitest";
import { MockFetcher } from "@wayline/testing";
import { createPasswordResetEmailSender } from "./resend-email-sender";

describe("password reset Resend adapter", () => {
  it("disables only when all configuration is absent", () => {
    const transport = new MockFetcher(() => Response.json({}));
    expect(
      createPasswordResetEmailSender(transport, {
        apiKey: undefined,
        fromEmail: undefined,
        baseUrl: undefined,
      }),
    ).toBeUndefined();
    expect(() =>
      createPasswordResetEmailSender(transport, {
        apiKey: "test-key",
        fromEmail: undefined,
        baseUrl: undefined,
      }),
    ).toThrow("must be configured together");
  });
  it.each([
    "not-a-url",
    "javascript:alert(1)",
    "https://user:pass@app.example.com",
    "https://app.example.com/path",
    "https://app.example.com?token=abc",
  ])("rejects invalid origins: %s", (baseUrl) => {
    expect(() =>
      createPasswordResetEmailSender(new MockFetcher(() => Response.json({})), {
        apiKey: "test-key",
        fromEmail: "accounts@example.com",
        baseUrl,
      }),
    ).toThrow("USER_RESET_BASE_URL");
  });
  it.each([200, 503])("uses the dedicated key and sender, translating HTTP %s", async (status) => {
    const fetcher = new MockFetcher(() => Response.json({}, { status }));
    const sender = createPasswordResetEmailSender(fetcher, {
      apiKey: "user-test-key",
      fromEmail: "accounts@example.com",
      baseUrl: "https://app.example.com",
    })!;
    expect(
      await sender.deliver({
        recipientEmail: "alice@example.com",
        recipientName: "Alice",
        token: "a".repeat(32),
        expiresAt: new Date(),
      }),
    ).toBe(status === 200 ? "sent" : "failed");
    const request = fetcher.requests[0]!;
    expect(request.headers.get("Authorization")).toBe("Bearer user-test-key");
    expect(await request.json()).toMatchObject({
      from: "accounts@example.com",
      to: "alice@example.com",
      subject: "Reset your Wayline password",
    });
  });
});
