import { HubError, type HubErrorStatus } from "../../shared/domain/error";

export class DeliveryRequestError extends HubError {
  constructor(code: number, status: HubErrorStatus, publicMessage: string) {
    super(code, status, publicMessage);
    this.name = "DeliveryRequestError";
  }
}

export const deliveryRequestErrors = {
  invalidInput: new DeliveryRequestError(421001, 400, "invalid task request"),
  authenticationRequired: new DeliveryRequestError(421002, 401, "authentication required"),
  forbidden: new DeliveryRequestError(421003, 403, "forbidden"),
  notFound: new DeliveryRequestError(421004, 404, "task resource not found"),
  conflict: new DeliveryRequestError(421005, 409, "task resource conflict"),
} as const;
