import { HubError } from "../../shared/domain/error";

export const taskExecutionErrors = {
  invalidInput: new HubError(421001, 400, "invalid task execution input"),
  authenticationRequired: new HubError(421002, 401, "authentication required"),
  forbidden: new HubError(421003, 403, "forbidden"),
  notFound: new HubError(421004, 404, "task execution not found"),
  conflict: new HubError(421005, 409, "task execution conflict"),
} as const;
