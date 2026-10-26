import { type ActorContext, ActorType } from "@wayline/common/identity";
import { paginateByCursor, type Page } from "@wayline/common/pagination";
import type { AuditEvent } from "../../audit/domain/audit-event";
import type { OrganizationAccessPolicy } from "../../organization/domain/access";
import type { TaskDiscussionTransaction } from "../../shared/app/transaction";
import type { OrganizationBoundary } from "../../shared/app/context";
import { isUuid } from "../../shared/domain/validation";
import type { CreateTaskNodeCommentRequest, ListCommentsRequest } from "../app/dto";
import { maxNodeRefsPerBatch } from "../app/dto";
import { taskDiscussionErrors } from "../domain/error";
import type { TaskNodeComment } from "../domain/task-node-comment";
import type { NodeCommentRow } from "../domain/store";

export interface NodeCommentsBatch {
  items: Array<{ nodeRef: string; comments: NodeCommentRow[] }>;
}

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
    const admin = requireActor(actor, ActorType.AdminUser);
    requireUuid(deliveryRequestId);
    requireUuid(input.developer_profile_id);
    return await this.transaction.run(async ({ developerEligibility, taskDiscussions, audits }) => {
      const visibleNode = await taskDiscussions.findNode(deliveryRequestId, nodeRef);
      if (!visibleNode) throw taskDiscussionErrors.notFound;
      if (!(await developerEligibility.allAssignable([input.developer_profile_id]))) {
        throw taskDiscussionErrors.invalidInput;
      }
      const node = await taskDiscussions.lockNode(deliveryRequestId, nodeRef);
      if (!node) throw taskDiscussionErrors.notFound;
      const now = this.now();
      const comment: TaskNodeComment = {
        id: crypto.randomUUID(),
        taskNodeId: node.taskNodeId,
        developerProfileId: input.developer_profile_id,
        content: input.content,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      await taskDiscussions.createComment(comment);
      await audits.append(
        auditEvent(
          admin,
          comment.id,
          node.organizationId,
          requestId,
          {
            delivery_request_id: deliveryRequestId,
            node_ref: nodeRef,
            developer_profile_id: input.developer_profile_id,
          },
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
    boundary: OrganizationBoundary = {},
  ): Promise<Page<TaskNodeComment> & { nodeRef: string }> {
    const authenticated = requireActor(actor);
    requireUuid(deliveryRequestId);
    if (boundary.expectedOrganizationId) requireUuid(boundary.expectedOrganizationId);
    return await this.transaction.run(async ({ organizationAccess, taskDiscussions }) => {
      const node = await taskDiscussions.findNode(deliveryRequestId, nodeRef);
      if (
        !node ||
        (boundary.expectedOrganizationId && node.organizationId !== boundary.expectedOrganizationId)
      )
        throw taskDiscussionErrors.notFound;
      if (authenticated.type === ActorType.HubUser) {
        await requireMembership(organizationAccess, node.organizationId, authenticated.id);
      }
      const page = await paginateByCursor({
        request: input,
        invalidInput: taskDiscussionErrors.invalidInput,
        load: (query) => taskDiscussions.listComments(node.taskNodeId, query),
        cursorOf: (comment) => ({ createdAt: comment.createdAt, id: comment.id }),
      });
      return { ...page, nodeRef };
    });
  }

  async listCommentsByNodes(
    actor: ActorContext | null,
    deliveryRequestId: string,
    nodeRefs: string[],
    boundary: OrganizationBoundary = {},
  ): Promise<NodeCommentsBatch> {
    const authenticated = requireActor(actor);
    requireUuid(deliveryRequestId);
    if (boundary.expectedOrganizationId) requireUuid(boundary.expectedOrganizationId);
    const refs = [...new Set(nodeRefs)];
    if (refs.length === 0 || refs.length > maxNodeRefsPerBatch) {
      throw taskDiscussionErrors.invalidInput;
    }
    return await this.transaction.run(async ({ organizationAccess, taskDiscussions }) => {
      const nodes = await taskDiscussions.findNodes(deliveryRequestId, refs);
      if (
        nodes.some(
          (node) =>
            boundary.expectedOrganizationId &&
            node.organizationId !== boundary.expectedOrganizationId,
        )
      )
        throw taskDiscussionErrors.notFound;
      if (nodes.length > 0 && authenticated.type === ActorType.HubUser) {
        await requireMembership(organizationAccess, nodes[0]!.organizationId, authenticated.id);
      }
      const rows = await taskDiscussions.listCommentsForNodes(nodes.map((node) => node.taskNodeId));
      const commentsByNode = new Map<string, NodeCommentRow[]>();
      for (const row of rows) {
        const group = commentsByNode.get(row.taskNodeId) ?? [];
        group.push(row);
        commentsByNode.set(row.taskNodeId, group);
      }
      return {
        items: nodes.map((node) => ({
          nodeRef: node.nodeRef,
          comments: commentsByNode.get(node.taskNodeId) ?? [],
        })),
      };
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

function requireActor(actor: ActorContext | null, expectedType?: ActorType): ActorContext {
  if (!actor || !isUuid(actor.id)) throw taskDiscussionErrors.authenticationRequired;
  if (expectedType !== undefined && actor.type !== expectedType)
    throw taskDiscussionErrors.forbidden;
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
