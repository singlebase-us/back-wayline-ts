import {
  type GitHubOAuthProvider,
  type OAuthIdentity,
  OAuthCredentialRejectedError,
  OAuthProviderRequestError,
  OAuthVerifiedEmailRequiredError,
  oauthProvider,
} from "../domain/oauth";

const githubTokenUrl = "https://github.com/login/oauth/access_token";
const githubApiUrl = "https://api.github.com";

interface GitHubOAuthOptions {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetcher?: typeof fetch;
}

export class GitHubAuthorizationCodeOAuthProvider implements GitHubOAuthProvider {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly redirectUri: string;
  private readonly fetcher: typeof fetch;

  constructor(options: GitHubOAuthOptions) {
    this.clientId = required(options.clientId, "USER_GITHUB_CLIENT_ID");
    this.clientSecret = required(options.clientSecret, "USER_GITHUB_CLIENT_SECRET");
    this.redirectUri = required(options.redirectUri, "USER_GITHUB_REDIRECT_URI");
    this.fetcher = options.fetcher ?? fetch;
  }

  async authenticate(code: string, codeVerifier: string): Promise<OAuthIdentity> {
    const token = await this.exchangeCode(code, codeVerifier);
    const [profile, emails] = await Promise.all([
      this.githubJson("/user", token),
      this.githubJson("/user/emails", token, true),
    ]);

    const subject = numericId(profile);
    const login = stringField(profile, "login");
    if (!subject || !login) throw new OAuthProviderRequestError();

    const email = verifiedEmail(emails);
    if (!email) throw new OAuthVerifiedEmailRequiredError();
    const name = nullableStringField(profile, "name");
    return {
      provider: oauthProvider.github,
      subject,
      email,
      emailVerified: true,
      username: name || login,
    };
  }

  private async exchangeCode(code: string, codeVerifier: string): Promise<string> {
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      code,
      redirect_uri: this.redirectUri,
      code_verifier: codeVerifier,
    });
    const response = await this.request(githubTokenUrl, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });
    const data = await responseJson(response);
    if (!response.ok || stringField(data, "error")) {
      if (response.status < 500) throw new OAuthCredentialRejectedError();
      throw new OAuthProviderRequestError();
    }
    const token = stringField(data, "access_token");
    if (!token) throw new OAuthProviderRequestError();
    return token;
  }

  private async githubJson(path: string, token: string, emailRequest = false): Promise<unknown> {
    const response = await this.request(`${githubApiUrl}${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "wayline-user-worker",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (!response.ok) {
      if (emailRequest && (response.status === 403 || response.status === 404)) {
        throw new OAuthVerifiedEmailRequiredError();
      }
      if (response.status === 401) throw new OAuthCredentialRejectedError();
      throw new OAuthProviderRequestError();
    }
    return await responseJson(response);
  }

  private async request(input: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetcher(input, init);
    } catch (error) {
      throw new OAuthProviderRequestError({ cause: error });
    }
  }
}

function verifiedEmail(input: unknown): string | null {
  if (!Array.isArray(input)) throw new OAuthProviderRequestError();
  const emails = input.filter(isRecord);
  const preferred =
    emails.find((entry) => entry.verified === true && entry.primary === true) ??
    emails.find((entry) => entry.verified === true);
  return preferred ? stringField(preferred, "email") : null;
}

function numericId(input: unknown): string | null {
  if (!isRecord(input)) return null;
  const id = input.id;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? String(id) : null;
}

function stringField(input: unknown, field: string): string | null {
  if (!isRecord(input)) return null;
  const value = input[field];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nullableStringField(input: unknown, field: string): string | null {
  if (!isRecord(input)) return null;
  const value = input[field];
  return typeof value === "string" ? value : null;
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}

async function responseJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    throw new OAuthProviderRequestError({ cause: error });
  }
}

function required(value: string, name: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${name} is required`);
  return normalized;
}
