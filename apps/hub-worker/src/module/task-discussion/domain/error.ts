import { HubError, type HubErrorStatus } from "../../shared/domain/error";

export class TaskDiscussionError extends HubError {
  constructor(code: number, status: HubErrorStatus, publicMessage: string) {
    super(code, status, publicMessage);
    this.name = "TaskDiscussionError";
  }
}

export const taskDiscussionErrors = {
  invalidInput: new TaskDiscussionError(421001, 400, "invalid task request"),
  authenticationRequired: new TaskDiscussionError(421002, 401, "authentication required"),
  forbidden: new TaskDiscussionError(421003, 403, "forbidden"),
  notFound: new TaskDiscussionError(421004, 404, "task resource not found"),
} as const;
