import { HubError } from "../../shared/domain/error";
export const taskGraphErrors = {
  invalidInput: new HubError(421001, 400, "invalid task request"),
  authenticationRequired: new HubError(421002, 401, "authentication required"),
  forbidden: new HubError(421003, 403, "forbidden"),
  notFound: new HubError(421004, 404, "task resource not found"),
  conflict: new HubError(421005, 409, "task resource conflict"),
  graphInvalid: new HubError(421008, 400, "invalid task graph"),
};
