import { type ActorContext, ActorType } from "@wayline/common/identity";
import type { AuditEvent } from "../../audit/domain/audit-event";
import type { OrganizationAccessPolicy } from "../../organization/domain/access";
import { paginateByCursor, type Page } from "../../shared/app/pagination";
import type { TaskDiscussionTransaction } from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import type { CreateTaskNodeCommentRequest, ListCommentsRequest } from "../app/dto";
import { taskDiscussionErrors } from "../domain/error";
import type { TaskNodeComment } from "../domain/task-node-comment";

export class TaskDiscussionService {
  constructor(
    private readonly transaction: TaskDiscussionTransaction,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async createComment(
    actor: ActorContext | null,
    deliveryRequestId: string,
    nodeRef: string,
    input: CreateTaskNodeCommentRequest,
    requestId: string,
  ): Promise<{ comment: TaskNodeComment; nodeRef: string }> {
    const user = requireUser(actor);
    requireUuid(deliveryRequestId);
    return await this.transaction.run(async ({ organizationAccess, taskDiscussions, audits }) => {
      const visibleNode = await taskDiscussions.findNode(deliveryRequestId, nodeRef);
      if (!visibleNode) throw taskDiscussionErrors.notFound;
      await requireMembership(organizationAccess, visibleNode.organizationId, user.id);
      const node = await taskDiscussions.lockNode(deliveryRequestId, nodeRef);
      if (!node) throw taskDiscussionErrors.notFound;
      const now = this.now();
      const comment: TaskNodeComment = {
        id: crypto.randomUUID(),
        taskNodeId: node.taskNodeId,
        userId: user.id,
        content: input.content,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      await taskDiscussions.createComment(comment);
      await audits.append(
        auditEvent(
          user,
          comment.id,
          node.organizationId,
          requestId,
          { delivery_request_id: deliveryRequestId, node_ref: nodeRef },
          now,
        ),
      );
      return { comment, nodeRef };
    });
  }

  async listComments(
    actor: ActorContext | null,
    deliveryRequestId: string,
    nodeRef: string,
    input: ListCommentsRequest,
  ): Promise<Page<TaskNodeComment> & { nodeRef: string }> {
    const user = requireUser(actor);
    requireUuid(deliveryRequestId);
    return await this.transaction.run(async ({ organizationAccess, taskDiscussions }) => {
      const node = await taskDiscussions.findNode(deliveryRequestId, nodeRef);
      if (!node) throw taskDiscussionErrors.notFound;
      await requireMembership(organizationAccess, node.organizationId, user.id);
      const page = await paginateByCursor({
        request: input,
        invalidInput: taskDiscussionErrors.invalidInput,
        load: (query) => taskDiscussions.listComments(node.taskNodeId, query),
        cursorOf: (comment) => ({ createdAt: comment.createdAt, id: comment.id }),
      });
      return { ...page, nodeRef };
    });
  }
}

async function requireMembership(
  organizationAccess: OrganizationAccessPolicy,
  organizationId: string,
  userId: string,
): Promise<void> {
  if (!(await organizationAccess.hasMembership(organizationId, userId))) {
    throw taskDiscussionErrors.notFound;
  }
}

function requireUser(actor: ActorContext | null): ActorContext {
  if (!actor || !isUuid(actor.id)) throw taskDiscussionErrors.authenticationRequired;
  if (actor.type !== ActorType.HubUser) throw taskDiscussionErrors.forbidden;
  return actor;
}

function requireUuid(value: string): void {
  if (!isUuid(value)) throw taskDiscussionErrors.invalidInput;
}

function auditEvent(
  actor: ActorContext,
  resourceId: string,
  organizationId: string,
  requestId: string,
  changes: Record<string, unknown>,
  createdAt: Date,
): AuditEvent {
  return {
    id: crypto.randomUUID(),
    actorType: actor.type,
    actorId: actor.id,
    action: "task_node_comment.created",
    resourceType: "task_node_comment",
    resourceId,
    organizationId,
    requestId,
    changes,
    createdAt,
  };
}
