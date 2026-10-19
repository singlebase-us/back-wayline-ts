import { z } from "@hono/zod-openapi";
import { internalHeaders } from "@wayline/contracts";
import type { ActorContext } from "../domain/actor";
import { hubAccessErrors } from "../domain/error";

export const errorResponseSchema = z
  .object({ code: z.number().int(), message: z.string() })
  .openapi("HubErrorResponse");

export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).optional(),
});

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

export function successSchema<T extends z.ZodType>(name: string, data: T) {
  return z.object({ code: z.literal(0), message: z.literal("ok"), data }).openapi(name);
}

export function pageSchema<T extends z.ZodType>(name: string, item: T) {
  return successSchema(
    name,
    z.object({ items: z.array(item), next_cursor: z.string().nullable() }),
  );
}

export function jsonBody<T extends z.ZodType>(schema: T, description: string) {
  return {
    required: true,
    description,
    content: { "application/json": { schema } },
  };
}

export function jsonResponse<T extends z.ZodType>(description: string, schema: T) {
  return { description, content: { "application/json": { schema } } };
}
