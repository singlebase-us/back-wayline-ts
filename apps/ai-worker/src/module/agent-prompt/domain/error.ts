import { AiError, type AiErrorStatus } from "../../shared/domain/error";

export class AgentPromptError extends AiError {
  constructor(code: number, status: AiErrorStatus, publicMessage: string) {
    super(code, status, publicMessage);
    this.name = "AgentPromptError";
  }
}

export const agentPromptErrors = {
  invalidInput: new AgentPromptError(431001, 400, "invalid request"),
  authenticationRequired: new AgentPromptError(431002, 401, "authentication required"),
  adminRequired: new AgentPromptError(431003, 403, "forbidden"),
  notFound: new AgentPromptError(431004, 404, "resource not found"),
  conflict: new AgentPromptError(431005, 409, "prompt key already exists"),
} as const;
