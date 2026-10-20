import type {
  AdminDeliveryRequestListItemView,
  DeliveryRequestRevisionView,
  DeliveryRequestView,
  TaskGroupView,
} from "../app/dto";
import type {
  DeliveryRequest,
  DeliveryRequestRevision,
  TaskGroup,
} from "../domain/delivery-request";
import type { DeliveryRequestReadModel } from "../domain/repository";

export function presentTaskGroup(group: TaskGroup): TaskGroupView {
  return {
    id: group.id,
    organization_id: group.organizationId,
    name: group.name,
    is_default: group.isDefault,
    created_at: group.createdAt.toISOString(),
    updated_at: group.updatedAt.toISOString(),
  };
}

export function presentDeliveryRequest(request: DeliveryRequest): DeliveryRequestView {
  return {
    id: request.id,
    organization_id: request.organizationId,
    task_group_id: request.taskGroupId,
    title: request.title,
    description: request.description,
    status: request.status,
    current_revision_number: request.currentRevisionNumber,
    graph_revision: request.graphRevision,
    user_id: request.userId,
    created_at: request.createdAt.toISOString(),
    updated_at: request.updatedAt.toISOString(),
  };
}

export function presentAdminDeliveryRequestListItem(
  result: DeliveryRequestReadModel,
): AdminDeliveryRequestListItemView {
  return {
    ...presentDeliveryRequest(result.request),
    organization_name: result.organizationName,
  };
}

export function presentRevision(revision: DeliveryRequestRevision): DeliveryRequestRevisionView {
  return {
    id: revision.id,
    delivery_request_id: revision.deliveryRequestId,
    revision_number: revision.revisionNumber,
    title: revision.title,
    description: revision.description,
    change_summary: revision.changeSummary,
    user_id: revision.userId,
    created_at: revision.createdAt.toISOString(),
    updated_at: revision.updatedAt.toISOString(),
  };
}
