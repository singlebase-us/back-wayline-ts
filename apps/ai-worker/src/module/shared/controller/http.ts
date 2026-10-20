import {
  type ActorContext,
  type ActorType,
  resolveTrustedActor,
  TrustedActorFailure,
} from "@wayline/common/identity";
import { createErrorResponseSchema } from "@wayline/platform/http/contract";
import { aiAccessErrors } from "../domain/error";

export const errorResponseSchema = createErrorResponseSchema("AiErrorResponse");

export function actorFromRequest(request: Request, expectedType: ActorType): ActorContext | null {
  const result = resolveTrustedActor(request.headers, expectedType);
  if (result.success) return result.actor;
  if (
    result.failure === TrustedActorFailure.ConflictingHeaders ||
    result.failure === TrustedActorFailure.UnexpectedType
  ) {
    throw aiAccessErrors.conflictingActorHeaders;
  }
  return null;
}
