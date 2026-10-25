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
  invalidEmail: new OrganizationError(422001, 400, "invalid invitation email"),
  invitationQuotaExceeded: new OrganizationError(422002, 409, "invitation quota exceeded"),
  invitationNotAcceptable: new OrganizationError(422003, 409, "invitation is not acceptable"),
  invitationAlreadyMember: new OrganizationError(422004, 409, "user is already a member"),
  invitationResendTooSoon: new OrganizationError(422005, 409, "invitation was sent too recently"),
  invitationSelfForbidden: new OrganizationError(422006, 409, "cannot invite yourself"),
  invitationIdentityUnavailable: new OrganizationError(422007, 503, "inviter identity unavailable"),
} as const;
