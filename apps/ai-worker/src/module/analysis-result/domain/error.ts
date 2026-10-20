import { AiError, type AiErrorStatus } from "../../shared/domain/error";

export class AgentAnalysisResultError extends AiError {
  constructor(code: number, status: AiErrorStatus, publicMessage: string) {
    super(code, status, publicMessage);
    this.name = "AgentAnalysisResultError";
  }
}

export const agentAnalysisResultErrors = {
  invalidInput: new AgentAnalysisResultError(432001, 400, "invalid request"),
  authenticationRequired: new AgentAnalysisResultError(432002, 401, "authentication required"),
  adminRequired: new AgentAnalysisResultError(432003, 403, "forbidden"),
  notFound: new AgentAnalysisResultError(432004, 404, "resource not found"),
  promptNotFound: new AgentAnalysisResultError(432005, 400, "prompt version not found"),
} as const;
