import { describe, expect, it } from "vitest";
import { ResendEmailClient, type EmailTransport } from "./email";

const apiKey = "re_secret_key_not_loggable";

class TestTransport implements EmailTransport {
  readonly requests: Request[] = [];

  constructor(private readonly response: () => Response | Promise<Response>) {}

  async fetch(request: Request): Promise<Response> {
    this.requests.push(request);
    return this.response();
  }
}

function client(transport: EmailTransport) {
  return new ResendEmailClient(transport, {
    apiKey,
    fromEmail: "Wayline <no-reply@example.com>",
    apiUrl: "https://api.resend.test/emails",
  });
}

const message = {
  to: "alex@corp.com",
  subject: "Reset your password",
  text: "Open the link.",
  html: "<p>Open the link.</p>",
};

describe("ResendEmailClient", () => {
  it("posts the message with the bearer key and reports delivery", async () => {
    const transport = new TestTransport(() => Response.json({ id: "email-1" }, { status: 201 }));

    expect(await client(transport).deliver(message)).toBe("sent");

    const request = transport.requests[0];
    expect(request?.method).toBe("POST");
    expect(request?.url).toBe("https://api.resend.test/emails");
    expect(request?.headers.get("Authorization")).toBe(`Bearer ${apiKey}`);
    const body = await request!.json<Record<string, string>>();
    expect(body).toMatchObject({
      from: "Wayline <no-reply@example.com>",
      to: "alex@corp.com",
      subject: "Reset your password",
      html: "<p>Open the link.</p>",
      text: "Open the link.",
    });
  });

  it("converges every failure into failed without throwing", async () => {
    const rejected = new TestTransport(() =>
      Response.json({ name: "missing_api_key" }, { status: 403 }),
    );
    expect(await client(rejected).deliver(message)).toBe("failed");

    const unreachable = new TestTransport(async () => {
      throw new Error("socket closed");
    });
    expect(await client(unreachable).deliver(message)).toBe("failed");
    expect(unreachable.requests).toHaveLength(1);
  });

  it("never echoes the api key into the request body", async () => {
    const transport = new TestTransport(() => Response.json({ id: "email-1" }));
    await client(transport).deliver(message);
    const body = await transport.requests[0]!.json<Record<string, string>>();
    expect(JSON.stringify(body)).not.toContain(apiKey);
  });

  it("honours the timeout option", async () => {
    const transport = new TestTransport(() => {
      throw new Error("unreachable");
    });
    const shortTimedOut = new ResendEmailClient(transport, {
      apiKey,
      fromEmail: "Wayline <no-reply@example.com>",
      timeoutMs: 1,
    });
    expect(await shortTimedOut.deliver(message)).toBe("failed");
    expect(transport.requests[0]?.signal).toBeDefined();
  });
});
