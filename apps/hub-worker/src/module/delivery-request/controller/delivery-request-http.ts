import type {
  AdminDeliveryRequestListItemView,
  DeliveryRequestView,
  TaskGroupView,
} from "../app/dto";
import type { DeliveryRequest, TaskGroup } from "../domain/delivery-request";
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
    current_version_id: request.currentVersionId,
    published_version_id: request.publishedVersionId,
    lock_version: request.lockVersion,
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
