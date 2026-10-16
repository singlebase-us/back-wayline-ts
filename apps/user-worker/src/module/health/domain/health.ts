export interface DatabasePinger {
  ping(): Promise<void>;
}

export class HealthUnavailableError extends Error {
  readonly code = 500000;
  readonly status = 503;
  readonly publicMessage = "service unavailable";

  constructor(options?: ErrorOptions) {
    super("service unavailable", options);
    this.name = "HealthUnavailableError";
  }
}
