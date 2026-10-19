import { HubError, type HubErrorStatus } from "../../shared/domain/error";

export class OrganizationError extends HubError {
  constructor(code: number, status: HubErrorStatus, publicMessage: string) {
    super(code, status, publicMessage);
    this.name = "OrganizationError";
  }
}

export const organizationErrors = {
  invalidInput: new OrganizationError(420001, 400, "invalid request"),
  authenticationRequired: new OrganizationError(420002, 401, "authentication required"),
  actorForbidden: new OrganizationError(420003, 403, "forbidden"),
  ownerRequired: new OrganizationError(420003, 403, "forbidden"),
  notFound: new OrganizationError(420004, 404, "resource not found"),
  stateConflict: new OrganizationError(420005, 409, "resource conflict"),
} as const;
