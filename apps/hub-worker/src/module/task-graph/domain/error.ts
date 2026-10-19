import { HubError, type HubErrorStatus } from "../../shared/domain/error";

export class TaskGraphError extends HubError {
  constructor(
    code: number,
    status: HubErrorStatus,
    publicMessage: string,
    readonly path?: string,
    readonly details?: Record<string, unknown>,
    readonly graphCode?: string,
  ) {
    super(code, status, publicMessage);
    this.name = "TaskGraphError";
  }
}

export const taskGraphErrors = {
  invalidInput: new TaskGraphError(421001, 400, "invalid task request"),
  authenticationRequired: new TaskGraphError(421002, 401, "authentication required"),
  forbidden: new TaskGraphError(421003, 403, "forbidden"),
  notFound: new TaskGraphError(421004, 404, "task resource not found"),
  graphRevisionConflict: new TaskGraphError(
    421006,
    409,
    "graph revision conflict",
    undefined,
    undefined,
    "GRAPH_REVISION_CONFLICT",
  ),
  mutationIdConflict: new TaskGraphError(
    421007,
    409,
    "mutation id conflict",
    undefined,
    undefined,
    "GRAPH_MUTATION_ID_CONFLICT",
  ),
  graphInvalid: new TaskGraphError(
    421008,
    400,
    "invalid task graph",
    undefined,
    undefined,
    "GRAPH_INVALID",
  ),
  graphNodeHasEdges: new TaskGraphError(
    421009,
    409,
    "delete node edges first",
    undefined,
    undefined,
    "GRAPH_NODE_HAS_EDGES",
  ),
} as const;

export function graphError(
  code: number,
  status: 400 | 409,
  message: string,
  path?: string,
  details?: Record<string, unknown>,
  graphCode = "GRAPH_INVALID",
): TaskGraphError {
  return new TaskGraphError(code, status, message, path, details, graphCode);
}
