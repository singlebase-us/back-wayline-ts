import { type ActorContext, ActorType } from "@wayline/common/identity";
import type { TaskExecutionTransaction } from "../../shared/app/transaction";
import type { OrganizationBoundary } from "../../shared/app/context";
import { isUuid } from "../../shared/domain/validation";
import type { ExecutionDocument, ExecutionNodeDocument, ExecutionPatchInput } from "../app/dto";
import { taskExecutionErrors as errors } from "../domain/error";
import type { TaskNodeExecutionState, TaskNodeIdentity } from "../domain/task-execution";

export class TaskExecutionService {
  constructor(private readonly transaction: TaskExecutionTransaction) {}

  async get(
    actor: ActorContext | null,
    id: string,
    boundary: OrganizationBoundary = {},
    versionId?: string,
  ): Promise<ExecutionDocument> {
    this.requireActor(actor, id);
    if (boundary.expectedOrganizationId && !isUuid(boundary.expectedOrganizationId))
      throw errors.invalidInput;
    if (versionId !== undefined && !isUuid(versionId)) throw errors.invalidInput;
    return this.transaction.run(async (repos) => {
      const request = await repos.deliveryRequests.findDeliveryRequest(id);
      if (
        !request ||
        (boundary.expectedOrganizationId &&
          request.organizationId !== boundary.expectedOrganizationId) ||
        !(await repos.organizationAccess.exists(request.organizationId))
      )
        throw errors.notFound;
      if (
        actor.type === ActorType.HubUser &&
        !(await repos.organizationAccess.hasMembership(request.organizationId, actor.id))
      )
        throw errors.notFound;
      // Execution state is versionless; a version only selects which node refs the document projects.
      const version = await repos.workflow.findVersion(id, versionId ?? request.currentVersionId);
      if (!version) throw errors.notFound;
      const nodes = await repos.taskExecutions.list(
        id,
        version.versionPayload.graph.nodes.map((node) => node.ref),
      );
      return {
        schema_version: "task-execution-document/v1",
        delivery_request_id: id,
        nodes: nodes.map(({ identity, execution }) => presentExecution(identity, execution)),
      };
    });
  }

  async update(
    actor: ActorContext | null,
    id: string,
    nodeRef: string,
    input: ExecutionPatchInput,
    requestId: string,
  ): Promise<ExecutionNodeDocument> {
    this.requireActor(actor, id);
    if (actor.type !== ActorType.AdminUser) throw errors.forbidden;
    return this.transaction.run(async (repos) => {
      const request = await repos.deliveryRequests.findDeliveryRequest(id);
      if (!request || !(await repos.organizationAccess.exists(request.organizationId)))
        throw errors.notFound;
      if (
        input.assignee_developer_profile_ids !== undefined &&
        !(await repos.developerEligibility.allAssignable(input.assignee_developer_profile_ids))
      )
        throw errors.invalidInput;
      const now = new Date();
      const result = await repos.taskExecutions.update(
        id,
        nodeRef,
        input.expected_lock_version,
        {
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.planned_start_at !== undefined
            ? { plannedStartAt: input.planned_start_at ? new Date(input.planned_start_at) : null }
            : {}),
          ...(input.assignee_developer_profile_ids !== undefined
            ? { assigneeDeveloperProfileIds: input.assignee_developer_profile_ids }
            : {}),
        },
        now,
      );
      if (result.kind === "not_found") throw errors.notFound;
      if (result.kind === "conflict") throw errors.conflict;
      await repos.audits.append({
        id: crypto.randomUUID(),
        actorType: actor.type,
        actorId: actor.id,
        action: "task_node.execution_updated",
        resourceType: "task_node",
        resourceId: result.identity.id,
        organizationId: request.organizationId,
        requestId,
        changes: input,
        createdAt: now,
      });
      return presentExecution(result.identity, result.execution);
    });
  }

  private requireActor(actor: ActorContext | null, id: string): asserts actor is ActorContext {
    if (!actor || !isUuid(actor.id)) throw errors.authenticationRequired;
    if (!isUuid(id)) throw errors.invalidInput;
  }
}

function presentExecution(
  identity: TaskNodeIdentity,
  execution: TaskNodeExecutionState,
): ExecutionNodeDocument {
  return {
    node_ref: identity.nodeRef,
    status: execution.status,
    priority: execution.priority,
    planned_start_at: execution.plannedStartAt?.toISOString() ?? null,
    assignee_developer_profile_ids: [...execution.assigneeDeveloperProfileIds].sort(),
    lock_version: execution.lockVersion,
    updated_at: execution.updatedAt.toISOString(),
  };
}
