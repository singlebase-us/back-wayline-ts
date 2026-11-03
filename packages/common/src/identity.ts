import { internalHeaders } from "@wayline/contracts";

export enum ActorType {
  HubUser = "user",
  AdminUser = "admin",
}

export enum TokenUse {
  Access = "access",
  Refresh = "refresh",
}

export interface ActorContext {
  type: ActorType;
  id: string;
}

export interface CliAuthorizationContext {
  clientId: string;
  sessionId: string;
}

export enum TrustedActorFailure {
  Missing = "missing",
  ConflictingHeaders = "conflicting_headers",
  UnexpectedType = "unexpected_type",
  InvalidId = "invalid_id",
  CliNotAllowed = "cli_not_allowed",
}

export interface TrustedActorOptions {
  /** CLI 凭据默认被拒绝；只有显式声明对 CLI 开放的接口才传 true。 */
  allowCli?: boolean;
}

export type TrustedActorResult =
  { success: true; actor: ActorContext } | { success: false; failure: TrustedActorFailure };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function resolveTrustedActor(
  headers: Headers,
  expectedType?: ActorType,
  options: TrustedActorOptions = {},
): TrustedActorResult {
  const userId = headerValue(headers, internalHeaders.userId);
  const adminId = headerValue(headers, internalHeaders.adminId);

  if (userId && adminId) return failure(TrustedActorFailure.ConflictingHeaders);
  if (!options.allowCli && isTrustedCliRequest(headers)) {
    return failure(TrustedActorFailure.CliNotAllowed);
  }

  let actor: ActorContext | null = null;
  if (userId) {
    actor = { type: ActorType.HubUser, id: userId };
  } else if (adminId) {
    actor = { type: ActorType.AdminUser, id: adminId };
  }

  if (!actor) return failure(TrustedActorFailure.Missing);
  if (expectedType !== undefined && actor.type !== expectedType) {
    return failure(TrustedActorFailure.UnexpectedType);
  }
  if (!uuidPattern.test(actor.id)) return failure(TrustedActorFailure.InvalidId);

  return { success: true, actor };
}

/** Gateway 只为 CLI 凭据注入 X-Auth-* 头，并剥离客户端自带的同名头；出现任一即视为 CLI 请求。 */
export function isTrustedCliRequest(headers: Headers): boolean {
  return Boolean(
    headerValue(headers, internalHeaders.authClientId) ||
    headerValue(headers, internalHeaders.authSessionId),
  );
}

export function resolveTrustedCliAuthorization(headers: Headers): CliAuthorizationContext | null {
  const clientId = headerValue(headers, internalHeaders.authClientId);
  const sessionId = headerValue(headers, internalHeaders.authSessionId);
  if (!clientId && !sessionId) return null;
  if (!clientId || !sessionId || !uuidPattern.test(sessionId)) return null;
  return { clientId, sessionId };
}

function headerValue(headers: Headers, name: string): string | null {
  return headers.get(name)?.trim() || null;
}

function failure(reason: TrustedActorFailure): TrustedActorResult {
  return { success: false, failure: reason };
}
