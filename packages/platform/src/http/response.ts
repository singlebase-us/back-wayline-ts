import type { Context } from "hono";
import { successBody, type ErrorBody } from "./contract";

export type { ErrorBody, SuccessBody } from "./contract";

export interface CodedError extends Error {
  readonly code: number;
  readonly status: 400 | 401 | 403 | 404 | 409 | 500 | 503;
  readonly publicMessage: string;
  readonly graphCode?: string;
  readonly path?: string;
  readonly details?: Record<string, unknown>;
}

export function success<T>(c: Context, data: T, status: 200 | 201 = 200): Response {
  return c.json(successBody(data), status);
}

export function errorResponse(c: Context, error: unknown): Response {
  if (isCodedError(error)) {
    const body: ErrorBody = {
      code: error.graphCode ?? error.code,
      message: error.publicMessage,
      ...(error.path === undefined ? {} : { path: error.path }),
      ...(error.details === undefined ? {} : { details: error.details }),
    };
    return c.json(body, error.status);
  }
  console.error(
    JSON.stringify({
      level: "error",
      message: "unhandled request error",
      request_id: c.get("requestId") as string | undefined,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  const body: ErrorBody = { code: 500000, message: "service error" };
  return c.json(body, 500);
}

function isCodedError(error: unknown): error is CodedError {
  if (!(error instanceof Error)) return false;
  const candidate = error as Partial<CodedError>;
  return (
    typeof candidate.code === "number" &&
    typeof candidate.status === "number" &&
    typeof candidate.publicMessage === "string"
  );
}
