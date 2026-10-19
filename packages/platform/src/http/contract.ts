import { z } from "@hono/zod-openapi";

export interface SuccessBody<T> {
  code: 0;
  message: "ok";
  data: T;
}

export interface ErrorBody {
  code: number | string;
  message: string;
  path?: string;
  details?: Record<string, unknown>;
}

interface JsonContent<T extends z.ZodType> {
  content: { "application/json": { schema: T } };
}

interface JsonBody<T extends z.ZodType> extends JsonContent<T> {
  required: true;
  description: string;
}

interface JsonResponse<T extends z.ZodType> extends JsonContent<T> {
  description: string;
}

export function createErrorResponseSchema(name: string) {
  return z
    .object({
      code: z.union([z.number().int(), z.string()]),
      message: z.string(),
      path: z.string().optional(),
      details: z.record(z.string(), z.unknown()).optional(),
    })
    .openapi(name);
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

export function jsonBody<T extends z.ZodType>(schema: T, description: string): JsonBody<T> {
  return {
    required: true,
    description,
    content: { "application/json": { schema } },
  };
}

export function jsonResponse<T extends z.ZodType>(description: string, schema: T): JsonResponse<T> {
  return { description, content: { "application/json": { schema } } };
}

export function successBody<T>(data: T): SuccessBody<T> {
  return { code: 0, message: "ok", data };
}

export function pageBody<T>(
  items: T[],
  nextCursor: string | null,
): SuccessBody<{
  items: T[];
  next_cursor: string | null;
}> {
  return successBody({ items, next_cursor: nextCursor });
}
