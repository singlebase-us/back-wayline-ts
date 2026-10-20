export type AiErrorStatus = 400 | 401 | 403 | 404 | 409 | 503;

export class AiError extends Error {
  constructor(
    readonly code: number,
    readonly status: AiErrorStatus,
    readonly publicMessage: string,
    options?: ErrorOptions,
  ) {
    super(publicMessage, options);
    this.name = "AiError";
  }
}

export const aiAccessErrors = {
  conflictingActorHeaders: new AiError(430003, 403, "forbidden"),
} as const;
