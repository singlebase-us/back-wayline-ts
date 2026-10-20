import { type ActorContext, ActorType } from "@wayline/common/identity";
import { paginateByCursor, type Page } from "@wayline/common/pagination";
import type { AuditEvent } from "../../audit/domain/audit-event";
import type { OrganizationAccessPolicy } from "../../organization/domain/access";
import type { DeliveryRequestTransaction } from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import type {
  CreateDeliveryRequestRequest,
  CreateDeliveryRequestRevisionRequest,
  CreateTaskGroupRequest,
  ListDeliveryRequestsRequest,
  ListRevisionsRequest,
  MoveDeliveryRequestRequest,
  UpdateDeliveryRequestStatusRequest,
  UpdateTaskGroupRequest,
} from "../app/dto";
import { deliveryRequestErrors as taskErrors } from "../domain/error";
import type {
  DeliveryRequest,
  DeliveryRequestRevision,
  TaskGroup,
} from "../domain/delivery-request";
import type { DeliveryRequestReadModel } from "../domain/repository";

export class DeliveryRequestService {
  constructor(
    private readonly transaction: DeliveryRequestTransaction,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async listGroups(actor: ActorContext | null, organizationId: string): Promise<TaskGroup[]> {
    const user = requireActor(actor, ActorType.HubUser);
    requireUuid(organizationId);
    return await this.transaction.run(async ({ organizationAccess, deliveryRequests }) => {
      await requireMembership(organizationAccess, organizationId, user.id);
      return await deliveryRequests.listGroups(organizationId);
    });
  }

  async createGroup(
    actor: ActorContext | null,
    organizationId: string,
    request: CreateTaskGroupRequest,
    requestId: string,
  ): Promise<TaskGroup> {
    const user = requireActor(actor, ActorType.HubUser);
    requireUuid(organizationId);
    return await this.transaction.run(async ({ organizationAccess, deliveryRequests, audits }) => {
      await requireMembership(organizationAccess, organizationId, user.id);
      const groups = await deliveryRequests.listGroups(organizationId);
      if (
        groups.some((group) => group.name?.toLocaleLowerCase() === request.name.toLocaleLowerCase())
      ) {
        throw taskErrors.conflict;
      }
      const now = this.now();
      const group: TaskGroup = {
        id: crypto.randomUUID(),
        organizationId,
        name: request.name,
        isDefault: false,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      await deliveryRequests.createGroup(group);
      await audits.append(
        auditEvent(
          user,
          "task_group.created",
          "task_group",
          group.id,
          organizationId,
          requestId,
          { name: { to: group.name } },
          now,
        ),
      );
      return group;
    });
  }

  async updateGroup(
    actor: ActorContext | null,
    id: string,
    request: UpdateTaskGroupRequest,
    requestId: string,
  ): Promise<TaskGroup> {
    const user = requireActor(actor, ActorType.HubUser);
    requireUuid(id);
    return await this.transaction.run(async ({ organizationAccess, deliveryRequests, audits }) => {
      const group = await deliveryRequests.findGroupById(id);
      if (!group) throw taskErrors.notFound;
      await requireMembership(organizationAccess, group.organizationId, user.id);
      if (group.isDefault) throw taskErrors.conflict;
      const groups = await deliveryRequests.listGroups(group.organizationId);
      if (
        groups.some(
          (candidate) =>
            candidate.id !== id &&
            candidate.name?.toLocaleLowerCase() === request.name.toLocaleLowerCase(),
        )
      ) {
        throw taskErrors.conflict;
      }
      if (group.name === request.name) return group;
      const now = this.now();
      const updated = await deliveryRequests.updateGroup(id, request.name, now);
      if (!updated) throw taskErrors.notFound;
      await audits.append(
        auditEvent(
          user,
          "task_group.updated",
          "task_group",
          id,
          group.organizationId,
          requestId,
          { name: { from: group.name, to: request.name } },
          now,
        ),
      );
      return updated;
    });
  }

  async deleteGroup(
    actor: ActorContext | null,
    id: string,
    requestId: string,
  ): Promise<{ id: string }> {
    const user = requireActor(actor, ActorType.HubUser);
    requireUuid(id);
    return await this.transaction.run(async ({ organizationAccess, deliveryRequests, audits }) => {
      const existing = await deliveryRequests.findGroupById(id, true);
      if (!existing) throw taskErrors.notFound;
      await requireMembership(organizationAccess, existing.organizationId, user.id);
      if (existing.isDeleted) return { id };
      const group = await deliveryRequests.lockGroup(id);
      if (!group) return { id };
      if (group.isDefault) throw taskErrors.conflict;
      const defaultGroup = await deliveryRequests.lockDefaultGroup(group.organizationId);
      if (!defaultGroup) throw taskErrors.conflict;
      const now = this.now();
      await deliveryRequests.moveRequestsBetweenGroups(group.id, defaultGroup.id, now);
      await deliveryRequests.softDeleteGroup(group.id, now);
      await audits.append(
        auditEvent(
          user,
          "task_group.deleted",
          "task_group",
          group.id,
          group.organizationId,
          requestId,
          { moved_to_group_id: defaultGroup.id, is_deleted: { from: false, to: true } },
          now,
        ),
      );
      return { id };
    });
  }

  async createDeliveryRequest(
    actor: ActorContext | null,
    organizationId: string,
    request: CreateDeliveryRequestRequest,
    requestId: string,
  ): Promise<DeliveryRequest> {
    const user = requireActor(actor, ActorType.HubUser);
    requireUuid(organizationId);
    return await this.transaction.run(async ({ organizationAccess, deliveryRequests, audits }) => {
      await requireMembership(organizationAccess, organizationId, user.id);
      const group = request.task_group_id
        ? await deliveryRequests.lockGroup(request.task_group_id)
        : await deliveryRequests.lockDefaultGroup(organizationId);
      if (!group || group.organizationId !== organizationId) throw taskErrors.notFound;
      const now = this.now();
      const deliveryRequest: DeliveryRequest = {
        id: crypto.randomUUID(),
        organizationId,
        taskGroupId: group.id,
        title: request.title,
        description: request.description,
        status: "pending_analysis",
        currentRevisionNumber: 1,
        graphRevision: 0,
        userId: user.id,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      const revision = buildRevision(deliveryRequest, 1, user.id, null, now);
      await deliveryRequests.createDeliveryRequest(deliveryRequest, revision);
      await audits.append(
        auditEvent(
          user,
          "delivery_request.created",
          "delivery_request",
          deliveryRequest.id,
          organizationId,
          requestId,
          {
            title: { to: deliveryRequest.title },
            status: { to: deliveryRequest.status },
            revision_number: { to: 1 },
          },
          now,
        ),
      );
      return deliveryRequest;
    });
  }

  async listDeliveryRequests(
    actor: ActorContext | null,
    request: ListDeliveryRequestsRequest,
    organizationId?: string,
  ): Promise<Page<DeliveryRequestReadModel>> {
    const authenticated = requireAuthenticatedActor(actor);
    if (organizationId) requireUuid(organizationId);
    const filterOrganizationId = organizationId ?? request.organization_id;
    return await this.transaction.run(async ({ organizationAccess, deliveryRequests }) => {
      if (authenticated.type === ActorType.HubUser) {
        if (!organizationId) throw taskErrors.invalidInput;
        await requireMembership(organizationAccess, organizationId, authenticated.id);
      }
      return await paginateByCursor({
        request,
        invalidInput: taskErrors.invalidInput,
        load: (page) =>
          deliveryRequests.listDeliveryRequests({
            ...page,
            ...(request.id ? { id: request.id } : {}),
            ...(request.user_id ? { userId: request.user_id } : {}),
            ...(filterOrganizationId ? { organizationId: filterOrganizationId } : {}),
            ...(request.task_group_id ? { taskGroupId: request.task_group_id } : {}),
            ...(request.status ? { status: request.status } : {}),
          }),
        cursorOf: (item) => ({
          createdAt: item.request.createdAt,
          id: item.request.id,
        }),
      });
    });
  }

  async getDeliveryRequest(actor: ActorContext | null, id: string): Promise<DeliveryRequest> {
    const authenticated = requireAuthenticatedActor(actor);
    requireUuid(id);
    return await this.transaction.run(async ({ organizationAccess, deliveryRequests }) => {
      const request = await deliveryRequests.findDeliveryRequest(id);
      if (!request) throw taskErrors.notFound;
      await requireOrganization(organizationAccess, request.organizationId);
      if (authenticated.type === ActorType.HubUser) {
        await requireMembership(organizationAccess, request.organizationId, authenticated.id);
      }
      return request;
    });
  }

  async moveDeliveryRequest(
    actor: ActorContext | null,
    id: string,
    input: MoveDeliveryRequestRequest,
    requestId: string,
  ): Promise<DeliveryRequest> {
    const user = requireActor(actor, ActorType.HubUser);
    requireUuid(id);
    return await this.transaction.run(async ({ organizationAccess, deliveryRequests, audits }) => {
      const visibleRequest = await deliveryRequests.findDeliveryRequest(id);
      if (!visibleRequest) throw taskErrors.notFound;
      await requireMembership(organizationAccess, visibleRequest.organizationId, user.id);

      // Lock the target group before the request, matching deleteGroup's group-before-request order.
      const group = await deliveryRequests.lockGroup(input.task_group_id);
      if (!group) throw taskErrors.notFound;
      const request = await deliveryRequests.lockDeliveryRequest(id);
      if (!request || group.organizationId !== request.organizationId) throw taskErrors.notFound;
      if (group.id === request.taskGroupId) return request;
      const now = this.now();
      const updated = await deliveryRequests.moveDeliveryRequest(id, group.id, now);
      if (!updated) throw taskErrors.notFound;
      await audits.append(
        auditEvent(
          user,
          "delivery_request.group_changed",
          "delivery_request",
          id,
          request.organizationId,
          requestId,
          { task_group_id: { from: request.taskGroupId, to: group.id } },
          now,
        ),
      );
      return updated;
    });
  }

  async appendRevision(
    actor: ActorContext | null,
    id: string,
    input: CreateDeliveryRequestRevisionRequest,
    requestId: string,
  ): Promise<DeliveryRequest> {
    const user = requireActor(actor, ActorType.HubUser);
    requireUuid(id);
    return await this.transaction.run(async ({ organizationAccess, deliveryRequests, audits }) => {
      const request = await deliveryRequests.lockDeliveryRequest(id);
      if (!request) throw taskErrors.notFound;
      await requireMembership(organizationAccess, request.organizationId, user.id);
      if (request.currentRevisionNumber !== input.base_revision_number) throw taskErrors.conflict;
      const now = this.now();
      const nextNumber = request.currentRevisionNumber + 1;
      const revision: DeliveryRequestRevision = {
        id: crypto.randomUUID(),
        deliveryRequestId: id,
        revisionNumber: nextNumber,
        title: input.title,
        description: input.description,
        changeSummary: input.change_summary ?? null,
        userId: user.id,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      const updated = await deliveryRequests.appendRevision(
        id,
        revision,
        { title: input.title, description: input.description, currentRevisionNumber: nextNumber },
        now,
      );
      if (!updated) throw taskErrors.notFound;
      await audits.append(
        auditEvent(
          user,
          "delivery_request.revised",
          "delivery_request_revision",
          revision.id,
          request.organizationId,
          requestId,
          {
            delivery_request_id: id,
            revision_number: { from: request.currentRevisionNumber, to: nextNumber },
          },
          now,
        ),
      );
      return updated;
    });
  }

  async listRevisions(
    actor: ActorContext | null,
    id: string,
    input: ListRevisionsRequest,
  ): Promise<Page<DeliveryRequestRevision>> {
    const request = await this.getDeliveryRequest(actor, id);
    const beforeRevisionNumber = decodeRevisionCursor(input.cursor);
    return await this.transaction.run(async ({ deliveryRequests }) => {
      const rows = await deliveryRequests.listRevisions(request.id, {
        limit: input.limit + 1,
        ...(beforeRevisionNumber ? { beforeRevisionNumber } : {}),
      });
      const hasNext = rows.length > input.limit;
      const items = hasNext ? rows.slice(0, input.limit) : rows;
      const last = items.at(-1);
      return {
        items,
        nextCursor: hasNext && last ? encodeRevisionCursor(last.revisionNumber) : null,
      };
    });
  }

  async getRevision(
    actor: ActorContext | null,
    id: string,
    revisionNumber: number,
  ): Promise<DeliveryRequestRevision> {
    const request = await this.getDeliveryRequest(actor, id);
    return await this.transaction.run(async ({ deliveryRequests }) => {
      const revision = await deliveryRequests.findRevision(request.id, revisionNumber);
      if (!revision) throw taskErrors.notFound;
      return revision;
    });
  }

  async updateStatus(
    actor: ActorContext | null,
    id: string,
    input: UpdateDeliveryRequestStatusRequest,
    requestId: string,
  ): Promise<DeliveryRequest> {
    const admin = requireActor(actor, ActorType.AdminUser);
    requireUuid(id);
    return await this.transaction.run(async ({ organizationAccess, deliveryRequests, audits }) => {
      const request = await deliveryRequests.lockDeliveryRequest(id);
      if (!request) throw taskErrors.notFound;
      await requireOrganization(organizationAccess, request.organizationId);
      if (request.status === input.status) return request;
      const now = this.now();
      const updated = await deliveryRequests.updateDeliveryRequestStatus(id, input.status, now);
      if (!updated) throw taskErrors.notFound;
      await audits.append(
        auditEvent(
          admin,
          "delivery_request.status_changed",
          "delivery_request",
          id,
          request.organizationId,
          requestId,
          { status: { from: request.status, to: input.status } },
          now,
        ),
      );
      return updated;
    });
  }
}

async function requireMembership(
  organizationAccess: OrganizationAccessPolicy,
  organizationId: string,
  userId: string,
) {
  if (!(await organizationAccess.hasMembership(organizationId, userId))) {
    throw taskErrors.notFound;
  }
}

async function requireOrganization(
  organizationAccess: OrganizationAccessPolicy,
  organizationId: string,
): Promise<void> {
  if (!(await organizationAccess.exists(organizationId))) throw taskErrors.notFound;
}

function requireAuthenticatedActor(actor: ActorContext | null): ActorContext {
  if (!actor || !isUuid(actor.id)) throw taskErrors.authenticationRequired;
  return actor;
}

function requireActor(actor: ActorContext | null, type: ActorType): ActorContext {
  const authenticated = requireAuthenticatedActor(actor);
  if (authenticated.type !== type) throw taskErrors.forbidden;
  return authenticated;
}

function requireUuid(value: string): void {
  if (!isUuid(value)) throw taskErrors.invalidInput;
}

function buildRevision(
  request: DeliveryRequest,
  revisionNumber: number,
  userId: string,
  changeSummary: string | null,
  now: Date,
): DeliveryRequestRevision {
  return {
    id: crypto.randomUUID(),
    deliveryRequestId: request.id,
    revisionNumber,
    title: request.title,
    description: request.description,
    changeSummary,
    userId,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

function encodeRevisionCursor(revisionNumber: number): string {
  return btoa(JSON.stringify({ before_revision_number: revisionNumber }))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

function decodeRevisionCursor(cursor: string | undefined): number | undefined {
  if (cursor === undefined) return undefined;
  try {
    const base64 = cursor.replaceAll("-", "+").replaceAll("_", "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const value: unknown = JSON.parse(atob(padded));
    if (
      !value ||
      typeof value !== "object" ||
      !("before_revision_number" in value) ||
      !Number.isSafeInteger(value.before_revision_number) ||
      Number(value.before_revision_number) <= 0
    ) {
      throw taskErrors.invalidInput;
    }
    return Number(value.before_revision_number);
  } catch (error) {
    if (error === taskErrors.invalidInput) throw error;
    throw taskErrors.invalidInput;
  }
}

function auditEvent(
  actor: ActorContext,
  action: string,
  resourceType: AuditEvent["resourceType"],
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
    action,
    resourceType,
    resourceId,
    organizationId,
    requestId,
    changes,
    createdAt,
  };
}
