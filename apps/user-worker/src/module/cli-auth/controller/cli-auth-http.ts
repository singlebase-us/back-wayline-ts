import type { CliSessionResponse, CliTokenResponse } from "../app/dto";
import type { CliSessionView, CliTokenResult } from "../domain/cli-auth";

export function presentCliToken(result: CliTokenResult): CliTokenResponse {
  return {
    access_token: result.accessToken,
    refresh_token: result.refreshToken,
    token_type: "Bearer",
    expires_in: result.accessExpiresIn,
    refresh_expires_in: result.refreshExpiresIn,
  };
}

export function presentCliSession(session: CliSessionView): CliSessionResponse {
  return {
    id: session.id,
    client_id: session.clientId,
    display_name: session.displayName,
    status: session.status,
    absolute_expires_at: session.absoluteExpiresAt.toISOString(),
    idle_expires_at: session.idleExpiresAt.toISOString(),
    last_used_at: session.lastUsedAt.toISOString(),
    created_at: session.createdAt.toISOString(),
  };
}
