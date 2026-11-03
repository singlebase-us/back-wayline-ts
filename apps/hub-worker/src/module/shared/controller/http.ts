import {
  type ActorContext,
  type ActorType,
  resolveTrustedActor,
  TrustedActorFailure,
} from "@wayline/common/identity";
import { createErrorResponseSchema } from "@wayline/platform/http/contract";
import { hubAccessErrors } from "../domain/error";

export const errorResponseSchema = createErrorResponseSchema("HubErrorResponse");

export interface ActorRequestOptions {
  /** CLI 凭据默认被拒绝；只有显式声明对 CLI 开放的接口才传 true。 */
  cli?: boolean;
}

export function actorFromRequest(
  request: Request,
  expectedType?: ActorType,
  options: ActorRequestOptions = {},
): ActorContext | null {
  const result = resolveTrustedActor(request.headers, expectedType, {
    allowCli: options.cli === true,
  });
  if (result.success) return result.actor;
  if (result.failure === TrustedActorFailure.CliNotAllowed) throw hubAccessErrors.cliForbidden;
  if (
    result.failure === TrustedActorFailure.ConflictingHeaders ||
    result.failure === TrustedActorFailure.UnexpectedType
  ) {
    throw hubAccessErrors.conflictingActorHeaders;
  }
  return null;
}
