type UserErrorStatus = 400 | 401 | 403 | 404 | 409 | 503;

export class UserError extends Error {
  constructor(
    readonly code: number,
    readonly status: UserErrorStatus,
    readonly publicMessage: string,
    options?: ErrorOptions,
  ) {
    super(publicMessage, options);
    this.name = "UserError";
  }
}

export const userErrors = {
  invalidInput: new UserError(410001, 400, "invalid request"),
  emailAlreadyExists: new UserError(410002, 409, "email already registered"),
  invalidCredentials: new UserError(410003, 401, "invalid email or password"),
  userDisabled: new UserError(410004, 403, "user is disabled"),
  unauthorized: new UserError(410005, 401, "authentication required"),
  actorForbidden: new UserError(410006, 403, "forbidden"),
  avatarNotFound: new UserError(410007, 400, "avatar object not found"),
  avatarStorageUnavailable: (cause: unknown) =>
    new UserError(410008, 503, "avatar storage unavailable", { cause }),
  invalidRefreshToken: new UserError(410009, 401, "invalid refresh token"),
  invalidOAuthCredential: new UserError(410010, 401, "invalid OAuth credential"),
  oauthProviderUnavailable: (cause: unknown) =>
    new UserError(410011, 503, "OAuth provider unavailable", { cause }),
  oauthVerifiedEmailRequired: new UserError(410012, 403, "verified email required"),
  userNotFound: new UserError(410013, 404, "user not found"),
  adminUserNotFound: new UserError(410014, 404, "admin user not found"),
  passwordResetTooSoon: new UserError(410015, 409, "too many password reset requests"),
  passwordResetUnavailable: new UserError(410016, 503, "password reset is unavailable"),
  invalidResetToken: new UserError(410017, 401, "invalid or expired password reset link"),
  invalidInviteCode: new UserError(410018, 403, "invalid invite code"),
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

export class AuthTokenProviderNotConfiguredError extends Error {
  constructor() {
    super("auth token provider is not configured");
    this.name = "AuthTokenProviderNotConfiguredError";
  }
}
