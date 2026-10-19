import { describe, expect, it, vi } from "vitest";
import { OAuthVerifiedEmailRequiredError } from "../domain/oauth";
import { GitHubAuthorizationCodeOAuthProvider } from "./github-oauth-provider";

describe("GitHubAuthorizationCodeOAuthProvider", () => {
  it("exchanges a PKCE authorization code and reads the primary verified email", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      if (url.endsWith("/login/oauth/access_token")) {
        const body = init?.body;
        if (!(body instanceof URLSearchParams)) throw new Error("expected URLSearchParams body");
        const encodedBody = body.toString();
        expect(encodedBody).toContain("client_secret=github-secret");
        expect(encodedBody).toContain(`code_verifier=${"v".repeat(43)}`);
        return json({ access_token: "temporary-token", token_type: "bearer" });
      }
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer temporary-token");
      if (url.endsWith("/user/emails")) {
        return json([
          { email: "secondary@example.com", primary: false, verified: true },
          { email: "alice@example.com", primary: true, verified: true },
        ]);
      }
      return json({ id: 123456, login: "octocat", name: "Alice" });
    });
    const provider = githubProvider(fetcher);

    await expect(provider.authenticate("authorization-code", "v".repeat(43))).resolves.toEqual({
      provider: "github",
      subject: "123456",
      email: "alice@example.com",
      emailVerified: true,
      username: "Alice",
    });
  });

  it("rejects an account without a verified email", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.endsWith("/login/oauth/access_token")) {
        return json({ access_token: "temporary-token" });
      }
      if (url.endsWith("/user/emails")) {
        return json([{ email: "alice@example.com", primary: true, verified: false }]);
      }
      return json({ id: 123456, login: "octocat", name: null });
    });

    await expect(
      githubProvider(fetcher as typeof fetch).authenticate("authorization-code", "v".repeat(43)),
    ).rejects.toBeInstanceOf(OAuthVerifiedEmailRequiredError);
  });
});

function githubProvider(fetcher: typeof fetch) {
  return new GitHubAuthorizationCodeOAuthProvider({
    clientId: "github-client",
    clientSecret: "github-secret",
    redirectUri: "https://app.example.com/oauth/github/callback",
    fetcher,
  });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}
