import type { PageCursor } from "@wayline/common/pagination";
import type { DeliveryRequest, TaskGroup } from "./delivery-request";

export interface OpenChangeSummary {
  id: string;
  status: "waiting_review" | "changes_requested";
  userConfirmed: boolean;
  adminConfirmed: boolean;
  updatedAt: Date;
}

export interface DeliveryRequestListQuery {
  limit: number;
  cursor?: PageCursor;
  id?: string;
  userId?: string;
  organizationId?: string;
  taskGroupId?: string;
  status?: DeliveryRequest["status"];
  openChangeStatus?: "open" | "waiting_review" | "changes_requested";
}

export interface DeliveryRequestReadModel {
  request: DeliveryRequest;
  organizationName: string;
  openChange: OpenChangeSummary | null;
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

  createDeliveryRequest(request: DeliveryRequest): Promise<void>;
  findDeliveryRequest(id: string, includeDeleted?: boolean): Promise<DeliveryRequest | null>;
  lockDeliveryRequest(id: string): Promise<DeliveryRequest | null>;
  listDeliveryRequests(query: DeliveryRequestListQuery): Promise<DeliveryRequestReadModel[]>;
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
  updateDeliveryRequestContent(
    id: string,
    content: Pick<DeliveryRequest, "title" | "description">,
    updatedAt: Date,
  ): Promise<DeliveryRequest | null>;
}
