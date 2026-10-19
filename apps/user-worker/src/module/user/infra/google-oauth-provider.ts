import { createRemoteJWKSet, customFetch, errors, jwtVerify } from "jose";
import {
  type GoogleOAuthProvider,
  type OAuthIdentity,
  OAuthCredentialRejectedError,
  OAuthProviderRequestError,
  OAuthVerifiedEmailRequiredError,
  oauthProvider,
} from "../domain/oauth";

const googleJwksUrl = new URL("https://www.googleapis.com/oauth2/v3/certs");
const googleIssuers = ["https://accounts.google.com", "accounts.google.com"];

export class GoogleIdTokenOAuthProvider implements GoogleOAuthProvider {
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;

  constructor(
    private readonly clientId: string,
    fetcher: typeof fetch = fetch,
  ) {
    if (!clientId.trim()) throw new Error("USER_GOOGLE_CLIENT_ID is required");
    this.jwks = createRemoteJWKSet(googleJwksUrl, { [customFetch]: fetcher });
  }

  async authenticate(credential: string): Promise<OAuthIdentity> {
    let payload: Awaited<ReturnType<typeof jwtVerify>>["payload"];
    try {
      ({ payload } = await jwtVerify(credential, this.jwks, {
        audience: this.clientId,
        issuer: googleIssuers,
      }));
    } catch (error) {
      if (error instanceof errors.JOSEError) {
        throw new OAuthCredentialRejectedError({ cause: error });
      }
      throw new OAuthProviderRequestError({ cause: error });
    }

    if (payload.email_verified !== true || typeof payload.email !== "string") {
      throw new OAuthVerifiedEmailRequiredError();
    }
    if (typeof payload.sub !== "string" || !payload.sub) {
      throw new OAuthCredentialRejectedError();
    }

    return {
      provider: oauthProvider.google,
      subject: payload.sub,
      email: payload.email,
      emailVerified: true,
      username: typeof payload.name === "string" ? payload.name : "",
    };
  }
}
