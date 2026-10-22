import type {
  AdminDeliveryRequestListItemView,
  DeliveryRequestListItemView,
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
    ...presentDeliveryRequestListItem(result),
    organization_name: result.organizationName,
  };
}

export function presentDeliveryRequestListItem(
  result: DeliveryRequestReadModel,
): DeliveryRequestListItemView {
  return {
    ...presentDeliveryRequest(result.request),
    open_change: result.openChange
      ? {
          id: result.openChange.id,
          status: result.openChange.status,
          user_confirmed: result.openChange.userConfirmed,
          admin_confirmed: result.openChange.adminConfirmed,
          updated_at: result.openChange.updatedAt.toISOString(),
        }
      : null,
  };
}
