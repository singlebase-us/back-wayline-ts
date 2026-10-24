import { describe, expect, it } from "vitest";
import { MockFetcher } from "@wayline/testing";
import type { InvitationEmailMessage } from "../domain/email-delivery";
import { createResendEmailSender } from "./resend-email-sender";

const apiKey = "re_secret_key_not_loggable";
const token = "0123456789abcdef0123456789abcdef";

function message(): InvitationEmailMessage {
  return {
    organizationName: "Acme Robotics",
    recipientEmail: "alex@corp.com",
    invitedByName: "ada.lovelace",
    token,
    expiresAt: new Date("2026-11-01T08:12:34.567Z"),
  };
}

function sender(fetcher: MockFetcher) {
  return createResendEmailSender(fetcher, {
    apiKey,
    fromEmail: "Wayline <invites@example.com>",
    inviteBaseUrl: "https://wayline.example.com",
    apiUrl: "https://api.resend.test/emails",
  });
}

describe("resend invitation email sender", () => {
  it("posts the rendered copy with the bearer key and reports delivery", async () => {
    const fetcher = new MockFetcher(() => Response.json({ id: "email-1" }, { status: 201 }));

    expect(await sender(fetcher)?.deliver(message())).toBe("sent");

    const request = fetcher.requests[0];
    expect(request?.method).toBe("POST");
    expect(request?.url).toBe("https://api.resend.test/emails");
    expect(request?.headers.get("Authorization")).toBe(`Bearer ${apiKey}`);
    expect(request).toBeDefined();
    const body = await request!.json<Record<string, string>>();
    expect(body).toMatchObject({
      from: "Wayline <invites@example.com>",
      to: "alex@corp.com",
      subject: "ada.lovelace invited you to join Acme Robotics on Wayline",
    });
    expect(body.html).toContain(`href="https://wayline.example.com/invite?token=${token}"`);
    expect(body.text).toContain("Your role: Collaborator");
  });

  it("reports failure without throwing so the invitation stays usable", async () => {
    const rejected = new MockFetcher(() =>
      Response.json({ name: "missing_api_key" }, { status: 403 }),
    );
    expect(await sender(rejected)?.deliver(message())).toBe("failed");

    const unreachable = new MockFetcher(async () => {
      throw new Error("socket closed");
    });
    expect(await sender(unreachable)?.deliver(message())).toBe("failed");
    expect(unreachable.requests).toHaveLength(1);
  });

  it("stays unconfigured when nothing is set and refuses a partial configuration", () => {
    const fetcher = new MockFetcher(() => Response.json({}));
    expect(
      createResendEmailSender(fetcher, {
        apiKey: "  ",
        fromEmail: undefined,
        inviteBaseUrl: "",
      }),
    ).toBeUndefined();

    expect(() =>
      createResendEmailSender(fetcher, {
        apiKey,
        fromEmail: "Wayline <invites@example.com>",
        inviteBaseUrl: undefined,
      }),
    ).toThrowError(
      "HUB_RESEND_API_KEY, HUB_RESEND_FROM_EMAIL and HUB_INVITE_BASE_URL must be configured together",
    );
  });

  it("never echoes the api key into the rendered email", async () => {
    const fetcher = new MockFetcher(() => Response.json({ id: "email-1" }));
    await sender(fetcher)?.deliver(message());
    const body = await fetcher.requests[0]!.json<Record<string, string>>();
    expect(JSON.stringify(body)).not.toContain(apiKey);
  });
});
