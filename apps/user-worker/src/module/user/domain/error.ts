type UserErrorStatus = 400 | 401 | 403 | 409;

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
} as const;

export class TokenIssuerNotConfiguredError extends Error {
  constructor() {
    super("token issuer is not configured");
    this.name = "TokenIssuerNotConfiguredError";
  }
}
