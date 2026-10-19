import { HubError, type HubErrorStatus } from "../../shared/domain/error";

export class DeveloperProfileError extends HubError {
  constructor(code: number, status: HubErrorStatus, publicMessage: string) {
    super(code, status, publicMessage);
    this.name = "DeveloperProfileError";
  }
}

export const developerProfileErrors = {
  invalidInput: new DeveloperProfileError(420001, 400, "invalid request"),
  authenticationRequired: new DeveloperProfileError(420002, 401, "authentication required"),
  adminRequired: new DeveloperProfileError(420003, 403, "forbidden"),
  notFound: new DeveloperProfileError(420004, 404, "resource not found"),
} as const;
