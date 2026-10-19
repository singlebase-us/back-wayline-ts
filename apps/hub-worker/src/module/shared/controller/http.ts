import { internalHeaders } from "@wayline/contracts";
import { createErrorResponseSchema } from "@wayline/platform/http/contract";
import type { ActorContext } from "../domain/actor";
import { hubAccessErrors } from "../domain/error";

export const errorResponseSchema = createErrorResponseSchema("HubErrorResponse");

export function actorFromRequest(
  request: Request,
  expectedType: ActorContext["type"],
): ActorContext | null {
  const userId = request.headers.get(internalHeaders.userId)?.trim();
  const adminId = request.headers.get(internalHeaders.adminId)?.trim();
  if (userId && adminId) throw hubAccessErrors.conflictingActorHeaders;
  if (expectedType === "user") {
    if (adminId) throw hubAccessErrors.conflictingActorHeaders;
    return userId ? { type: "user", id: userId } : null;
  }
  if (userId) throw hubAccessErrors.conflictingActorHeaders;
  if (adminId) return { type: "admin", id: adminId };
  return null;
}
