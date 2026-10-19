import type { PageCursor } from "../../shared/domain/pagination";
import type { DeliveryRequest, DeliveryRequestRevision, TaskGroup } from "./delivery-request";

export interface DeliveryRequestListQuery {
  limit: number;
  cursor?: PageCursor;
  organizationId?: string;
  taskGroupId?: string;
  status?: DeliveryRequest["status"];
}

export interface RevisionListQuery {
  limit: number;
  beforeRevisionNumber?: number;
}

export interface DeliveryRequestRepository {
  createGroup(group: TaskGroup): Promise<void>;
  listGroups(organizationId: string): Promise<TaskGroup[]>;
  findGroupById(id: string, includeDeleted?: boolean): Promise<TaskGroup | null>;
  findDefaultGroup(organizationId: string): Promise<TaskGroup | null>;
  lockGroup(id: string): Promise<TaskGroup | null>;
  lockDefaultGroup(organizationId: string): Promise<TaskGroup | null>;
  updateGroup(id: string, name: string, updatedAt: Date): Promise<TaskGroup | null>;
  moveRequestsBetweenGroups(
    sourceGroupId: string,
    targetGroupId: string,
    updatedAt: Date,
  ): Promise<void>;
  softDeleteGroup(id: string, updatedAt: Date): Promise<TaskGroup | null>;

  createDeliveryRequest(request: DeliveryRequest, revision: DeliveryRequestRevision): Promise<void>;
  findDeliveryRequest(id: string, includeDeleted?: boolean): Promise<DeliveryRequest | null>;
  lockDeliveryRequest(id: string): Promise<DeliveryRequest | null>;
  listDeliveryRequests(query: DeliveryRequestListQuery): Promise<DeliveryRequest[]>;
  moveDeliveryRequest(
    id: string,
    taskGroupId: string,
    updatedAt: Date,
  ): Promise<DeliveryRequest | null>;
  updateDeliveryRequestStatus(
    id: string,
    status: DeliveryRequest["status"],
    updatedAt: Date,
  ): Promise<DeliveryRequest | null>;
  appendRevision(
    id: string,
    revision: DeliveryRequestRevision,
    snapshot: Pick<DeliveryRequest, "title" | "description" | "currentRevisionNumber">,
    updatedAt: Date,
  ): Promise<DeliveryRequest | null>;
  listRevisions(
    deliveryRequestId: string,
    query: RevisionListQuery,
  ): Promise<DeliveryRequestRevision[]>;
  findRevision(
    deliveryRequestId: string,
    revisionNumber: number,
  ): Promise<DeliveryRequestRevision | null>;
}
