import { z } from "zod";

const clientIdSchema = z.string().trim().min(1).max(64).meta({ example: "wayline-cli" });

export const createDeviceAuthorizationRequestSchema = z
  .object({
    client_id: clientIdSchema,
    device_name: z.string().trim().min(1).max(128).default("Wayline CLI"),
  })
  .transform(({ client_id: clientId, device_name: deviceName }) => ({
    clientId,
    deviceName,
  }))
  .meta({ id: "CreateCliDeviceAuthorizationRequest" });

export const deviceAuthorizationDecisionRequestSchema = z
  .object({
    user_code: z.string().trim().min(1).max(16),
    decision: z.enum(["approve", "deny"]),
  })
  .transform(({ user_code: userCode, decision }) => ({ userCode, decision }))
  .meta({ id: "CliDeviceAuthorizationDecisionRequest" });

export const inspectDeviceAuthorizationRequestSchema = z
  .object({ user_code: z.string().trim().min(1).max(16) })
  .transform(({ user_code: userCode }) => ({ userCode }))
  .meta({ id: "InspectCliDeviceAuthorizationRequest" });

export const cliTokenRequestSchema = z
  .discriminatedUnion("grant_type", [
    z.object({
      grant_type: z.literal("urn:ietf:params:oauth:grant-type:device_code"),
      client_id: clientIdSchema,
      device_code: z.string().trim().min(1).max(256),
    }),
    z.object({
      grant_type: z.literal("refresh_token"),
      client_id: clientIdSchema,
      refresh_token: z.string().trim().min(1).max(256),
    }),
  ])
  .transform((request) =>
    request.grant_type === "refresh_token"
      ? {
          grantType: request.grant_type,
          clientId: request.client_id,
          refreshToken: request.refresh_token,
        }
      : {
          grantType: request.grant_type,
          clientId: request.client_id,
          deviceCode: request.device_code,
        },
  )
  .meta({ id: "CliTokenRequest" });

export const deviceAuthorizationResponseSchema = z
  .object({
    device_code: z.string(),
    user_code: z.string(),
    verification_uri: z.url(),
    verification_uri_complete: z.url(),
    expires_in: z.number().int().positive(),
    interval: z.number().int().positive(),
  })
  .meta({ id: "CliDeviceAuthorizationResponse" });

export const deviceAuthorizationDecisionResponseSchema = z
  .object({ decided: z.literal(true) })
  .meta({ id: "CliDeviceAuthorizationDecisionResponse" });

export const inspectedDeviceAuthorizationResponseSchema = z
  .object({
    client_id: z.string(),
    device_name: z.string(),
    requested_at: z.iso.datetime({ offset: true }),
    expires_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "InspectedCliDeviceAuthorizationResponse" });

export const cliTokenResponseSchema = z
  .object({
    access_token: z.string(),
    refresh_token: z.string(),
    token_type: z.literal("Bearer"),
    expires_in: z.number().int().positive(),
    refresh_expires_in: z.number().int().nonnegative(),
  })
  .meta({ id: "CliTokenResponse" });

export const cliOAuthErrorResponseSchema = z
  .object({
    error: z.enum([
      "authorization_pending",
      "slow_down",
      "access_denied",
      "expired_token",
      "invalid_grant",
      "invalid_client",
      "invalid_request",
    ]),
  })
  .meta({ id: "CliOAuthErrorResponse" });

export const cliSessionResponseSchema = z
  .object({
    id: z.uuid(),
    client_id: z.string(),
    display_name: z.string(),
    status: z.enum(["active", "revoked", "expired"]),
    absolute_expires_at: z.iso.datetime({ offset: true }),
    idle_expires_at: z.iso.datetime({ offset: true }),
    last_used_at: z.iso.datetime({ offset: true }),
    created_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "CliSessionResponse" });

export const cliSessionRevokedResponseSchema = z
  .object({ revoked: z.literal(true) })
  .meta({ id: "CliSessionRevokedResponse" });

export type CliTokenResponse = z.output<typeof cliTokenResponseSchema>;
export type CliSessionResponse = z.output<typeof cliSessionResponseSchema>;
