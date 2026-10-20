import type { AuditEvent } from "../../audit/domain/audit-event";
import type { PageCursor } from "@wayline/common/pagination";
import type {
  DeliveryRequest,
  DeliveryRequestRevision,
  TaskGroup,
} from "../../delivery-request/domain/delivery-request";
import type { DeveloperProfile } from "../../developer-profile/domain/developer-profile";
import type { Organization, OrganizationMembership } from "../../organization/domain/organization";
import type {
  DependencyEdge,
  GraphMutationRecord,
  TaskNode,
} from "../../task-graph/domain/task-graph";
import type { TaskNodeComment } from "../../task-discussion/domain/task-node-comment";

export interface HubState {
  organizations: Organization[];
  memberships: OrganizationMembership[];
  developerProfiles: DeveloperProfile[];
  auditEvents: AuditEvent[];
  taskGroups: TaskGroup[];
  deliveryRequests: DeliveryRequest[];
  deliveryRequestRevisions: DeliveryRequestRevision[];
  taskNodes: TaskNode[];
  dependencyEdges: DependencyEdge[];
  taskNodeComments: TaskNodeComment[];
  graphMutations: GraphMutationRecord[];
}

export function createEmptyHubState(): HubState {
  return {
    organizations: [],
    memberships: [],
    developerProfiles: [],
    auditEvents: [],
    taskGroups: [],
    deliveryRequests: [],
    deliveryRequestRevisions: [],
    taskNodes: [],
    dependencyEdges: [],
    taskNodeComments: [],
    graphMutations: [],
  };
}

export function beforeCursor(
  value: { createdAt: Date; id: string },
  cursor: PageCursor | undefined,
): boolean {
  if (!cursor) return true;
  const timeComparison = value.createdAt.getTime() - cursor.createdAt.getTime();
  return timeComparison < 0 || (timeComparison === 0 && value.id < cursor.id);
}

export function comparePage(
  left: { createdAt: Date; id: string },
  right: { createdAt: Date; id: string },
): number {
  const timeComparison = right.createdAt.getTime() - left.createdAt.getTime();
  return timeComparison || right.id.localeCompare(left.id);
}

export function afterCursor(
  value: { createdAt: Date; id: string },
  cursor: PageCursor | undefined,
): boolean {
  if (!cursor) return true;
  const timeComparison = value.createdAt.getTime() - cursor.createdAt.getTime();
  return timeComparison > 0 || (timeComparison === 0 && value.id > cursor.id);
}

export function compareAscendingPage(
  left: { createdAt: Date; id: string },
  right: { createdAt: Date; id: string },
): number {
  const timeComparison = left.createdAt.getTime() - right.createdAt.getTime();
  return timeComparison || left.id.localeCompare(right.id);
}
