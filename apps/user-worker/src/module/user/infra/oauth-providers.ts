import type { OAuthProviders } from "../domain/oauth";
import { GitHubAuthorizationCodeOAuthProvider } from "./github-oauth-provider";
import { GoogleIdTokenOAuthProvider } from "./google-oauth-provider";

export interface OAuthProviderConfiguration {
  googleClientId: string | undefined;
  githubClientId: string | undefined;
  githubClientSecret: string | undefined;
  githubRedirectUri: string | undefined;
  fetcher?: typeof fetch;
}

export function createOAuthProviders(configuration: OAuthProviderConfiguration): OAuthProviders {
  const googleClientId = optional(configuration.googleClientId);
  const github = [
    optional(configuration.githubClientId),
    optional(configuration.githubClientSecret),
    optional(configuration.githubRedirectUri),
  ] as const;
  if (github.some(Boolean) && !github.every(Boolean)) {
    throw new Error(
      "USER_GITHUB_CLIENT_ID, USER_GITHUB_CLIENT_SECRET and USER_GITHUB_REDIRECT_URI must be configured together",
    );
  }

  return {
    google: googleClientId
      ? new GoogleIdTokenOAuthProvider(googleClientId, configuration.fetcher)
      : null,
    github:
      github[0] && github[1] && github[2]
        ? new GitHubAuthorizationCodeOAuthProvider({
            clientId: github[0],
            clientSecret: github[1],
            redirectUri: github[2],
            ...(configuration.fetcher ? { fetcher: configuration.fetcher } : {}),
          })
        : null,
  };
}

function optional(value: string | undefined): string | undefined {
  return value?.trim() || undefined;
}
