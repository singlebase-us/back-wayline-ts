import { HubError, type HubErrorStatus } from "../../shared/domain/error";

export class DeveloperProfileError extends HubError {
  constructor(code: number, status: HubErrorStatus, publicMessage: string, options?: ErrorOptions) {
    super(code, status, publicMessage, options);
    this.name = "DeveloperProfileError";
  }
}

export const developerProfileErrors = {
  invalidInput: new DeveloperProfileError(420001, 400, "invalid request"),
  authenticationRequired: new DeveloperProfileError(420002, 401, "authentication required"),
  adminRequired: new DeveloperProfileError(420003, 403, "forbidden"),
  notFound: new DeveloperProfileError(420004, 404, "resource not found"),
  avatarNotFound: new DeveloperProfileError(420006, 400, "avatar object not found"),
  avatarStorageUnavailable: (cause: unknown) =>
    new DeveloperProfileError(420007, 503, "avatar storage unavailable", { cause }),
} as const;

export class AvatarObjectNotFoundError extends Error {
  constructor(options?: ErrorOptions) {
    super("avatar object not found", options);
    this.name = "AvatarObjectNotFoundError";
  }
}

export class InvalidAvatarImageError extends Error {
  constructor(options?: ErrorOptions) {
    super("invalid avatar image", options);
    this.name = "InvalidAvatarImageError";
  }
}

export class UnexpectedAvatarUriError extends Error {
  constructor() {
    super("OSS returned an unexpected avatar URI");
    this.name = "UnexpectedAvatarUriError";
  }
}

export class AvatarStorageNotConfiguredError extends Error {
  constructor() {
    super("avatar storage is not configured");
    this.name = "AvatarStorageNotConfiguredError";
  }
}
