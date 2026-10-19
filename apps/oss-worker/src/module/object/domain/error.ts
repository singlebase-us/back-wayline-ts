type OssErrorStatus = 400 | 401 | 403 | 404 | 503;

export class OssError extends Error {
  constructor(
    readonly code: number,
    readonly status: OssErrorStatus,
    readonly publicMessage: string,
    options?: ErrorOptions,
  ) {
    super(publicMessage, options);
    this.name = "OssError";
  }
}

export const ossErrors = {
  invalidInput: new OssError(440001, 400, "invalid request"),
  authenticationRequired: new OssError(440002, 401, "authentication required"),
  forbidden: new OssError(440003, 403, "forbidden"),
  notFound: new OssError(440004, 404, "object not found"),
  storageUnavailable: (cause: unknown) =>
    new OssError(440005, 503, "object storage unavailable", { cause }),
} as const;

export class ObjectNotFoundError extends Error {
  constructor(options?: ErrorOptions) {
    super("object not found", options);
    this.name = "ObjectNotFoundError";
  }
}
