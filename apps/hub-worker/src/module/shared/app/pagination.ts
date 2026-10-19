import { z } from "zod";
import type { PageCursor } from "../domain/pagination";

export type { PageCursor } from "../domain/pagination";

export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).optional(),
});

export type PageRequest = z.output<typeof pageQuerySchema>;

interface EncodedCursor {
  created_at: string;
  id: string;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function encodeCursor(cursor: PageCursor): string {
  const json = JSON.stringify({
    created_at: cursor.createdAt.toISOString(),
    id: cursor.id,
  } satisfies EncodedCursor);
  return btoa(json).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function decodeCursor(input: string | undefined): PageCursor | null | undefined {
  if (input === undefined) return undefined;
  try {
    const base64 = input.replaceAll("-", "+").replaceAll("_", "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const value: unknown = JSON.parse(atob(padded));
    if (!isEncodedCursor(value) || !uuidPattern.test(value.id)) return null;
    const createdAt = new Date(value.created_at);
    if (Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== value.created_at) {
      return null;
    }
    return { createdAt, id: value.id };
  } catch {
    return null;
  }
}

function isEncodedCursor(value: unknown): value is EncodedCursor {
  return (
    typeof value === "object" &&
    value !== null &&
    "created_at" in value &&
    typeof value.created_at === "string" &&
    "id" in value &&
    typeof value.id === "string"
  );
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
