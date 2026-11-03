export type HubErrorStatus = 400 | 401 | 403 | 404 | 409 | 503;

export class HubError extends Error {
  constructor(
    readonly code: number,
    readonly status: HubErrorStatus,
    readonly publicMessage: string,
    options?: ErrorOptions,
  ) {
    super(publicMessage, options);
    this.name = "HubError";
  }
}

export const hubAccessErrors = {
  conflictingActorHeaders: new HubError(420003, 403, "forbidden"),
  cliForbidden: new HubError(420008, 403, "CLI credentials cannot access this route"),
} as const;
