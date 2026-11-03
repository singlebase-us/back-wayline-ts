import { HubError, type HubErrorStatus } from "../../shared/domain/error";

export class ServicePointError extends HubError {
  constructor(code: number, status: HubErrorStatus, publicMessage: string) {
    super(code, status, publicMessage);
    this.name = "ServicePointError";
  }
}

export const servicePointErrors = {
  invalidInput: new ServicePointError(423001, 400, "invalid service point request"),
  authenticationRequired: new ServicePointError(423002, 401, "authentication required"),
  forbidden: new ServicePointError(423003, 403, "forbidden"),
  notFound: new ServicePointError(423004, 404, "service point resource not found"),
  conflict: new ServicePointError(423005, 409, "service point account conflict"),
  insufficientBalance: new ServicePointError(423006, 409, "insufficient service point balance"),
  taskQuotaExceeded: new ServicePointError(423007, 409, "task deduction quota exceeded"),
  nodeNotDeductible: new ServicePointError(423008, 409, "task node is not deductible"),
} as const;
