export const oauthProvider = {
  google: "google",
  github: "github",
} as const;

export type OAuthProvider = (typeof oauthProvider)[keyof typeof oauthProvider];

export interface OAuthIdentity {
  provider: OAuthProvider;
  subject: string;
  email: string;
  emailVerified: boolean;
  username: string;
}

export interface GoogleOAuthProvider {
  authenticate(credential: string): Promise<OAuthIdentity>;
}

export interface GitHubOAuthProvider {
  authenticate(code: string, codeVerifier: string): Promise<OAuthIdentity>;
}

export interface OAuthProviders {
  google: GoogleOAuthProvider | null;
  github: GitHubOAuthProvider | null;
}

export class OAuthCredentialRejectedError extends Error {
  constructor(options?: ErrorOptions) {
    super("OAuth credential was rejected", options);
    this.name = "OAuthCredentialRejectedError";
  }
}

export class OAuthVerifiedEmailRequiredError extends Error {
  constructor(options?: ErrorOptions) {
    super("OAuth identity has no verified email", options);
    this.name = "OAuthVerifiedEmailRequiredError";
  }
}

export class OAuthProviderRequestError extends Error {
  constructor(options?: ErrorOptions) {
    super("OAuth provider request failed", options);
    this.name = "OAuthProviderRequestError";
  }
}

export class OAuthProviderNotConfiguredError extends Error {
  constructor(provider: OAuthProvider) {
    super(`${provider} OAuth is not configured`);
    this.name = "OAuthProviderNotConfiguredError";
  }
}
