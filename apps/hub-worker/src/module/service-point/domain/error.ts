import { HubError, type HubErrorStatus } from "../../shared/domain/error";

export class ServicePointError extends HubError {
  constructor(
    code: number,
    status: HubErrorStatus,
    publicMessage: string,
    /** 返回给客户端的结构化上下文，例如还差多少点数、还剩多少额度。 */
    readonly details?: Record<string, unknown>,
  ) {
    super(code, status, publicMessage);
    this.name = "ServicePointError";
  }

  /** 共享错误是单例；需要携带本次请求的上下文时派生一个同码的新实例。 */
  withDetails(details: Record<string, unknown>): ServicePointError {
    return new ServicePointError(this.code, this.status, this.publicMessage, details);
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
