import { beforeCursor, comparePage, type HubState } from "../../shared/infra/in-memory-hub-state";
import type {
  DeliveryRequest,
  DeliveryRequestRevision,
  TaskGroup,
} from "../domain/delivery-request";
import type {
  DeliveryRequestListQuery,
  DeliveryRequestReadModel,
  DeliveryRequestRepository,
  RevisionListQuery,
} from "../domain/repository";

export class InMemoryDeliveryRequestRepository implements DeliveryRequestRepository {
  constructor(private readonly state: HubState) {}

  async createGroup(group: TaskGroup): Promise<void> {
    if (
      this.state.taskGroups.some(
        (candidate) =>
          !candidate.isDeleted &&
          candidate.organizationId === group.organizationId &&
          ((candidate.isDefault && group.isDefault) ||
            (candidate.name !== null &&
              group.name !== null &&
              candidate.name.toLocaleLowerCase() === group.name.toLocaleLowerCase())),
      )
    ) {
      throw new Error("task group conflict");
    }
    this.state.taskGroups.push(structuredClone(group));
  }

  async listGroups(organizationId: string): Promise<TaskGroup[]> {
    return this.state.taskGroups
      .filter((group) => group.organizationId === organizationId && !group.isDeleted)
      .sort(
        (left, right) =>
          Number(right.isDefault) - Number(left.isDefault) ||
          left.createdAt.getTime() - right.createdAt.getTime() ||
          left.id.localeCompare(right.id),
      )
      .map((group) => structuredClone(group));
  }

  async findGroupById(id: string, includeDeleted = false): Promise<TaskGroup | null> {
    const group = this.state.taskGroups.find(
      (candidate) => candidate.id === id && (includeDeleted || !candidate.isDeleted),
    );
    return group ? structuredClone(group) : null;
  }

  async findDefaultGroup(organizationId: string): Promise<TaskGroup | null> {
    const group = this.state.taskGroups.find(
      (candidate) =>
        candidate.organizationId === organizationId && candidate.isDefault && !candidate.isDeleted,
    );
    return group ? structuredClone(group) : null;
  }

  async lockGroup(id: string): Promise<TaskGroup | null> {
    return await this.findGroupById(id);
  }

  async lockDefaultGroup(organizationId: string): Promise<TaskGroup | null> {
    return await this.findDefaultGroup(organizationId);
  }

  async updateGroup(id: string, name: string, updatedAt: Date): Promise<TaskGroup | null> {
    const group = this.state.taskGroups.find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    if (!group) return null;
    group.name = name;
    group.updatedAt = updatedAt;
    return structuredClone(group);
  }

  async moveRequestsBetweenGroups(
    sourceGroupId: string,
    targetGroupId: string,
    updatedAt: Date,
  ): Promise<void> {
    for (const request of this.state.deliveryRequests) {
      if (request.taskGroupId === sourceGroupId && !request.isDeleted) {
        request.taskGroupId = targetGroupId;
        request.updatedAt = updatedAt;
      }
    }
  }

  async softDeleteGroup(id: string, updatedAt: Date): Promise<TaskGroup | null> {
    const group = this.state.taskGroups.find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    if (!group) return null;
    group.isDeleted = true;
    group.updatedAt = updatedAt;
    return structuredClone(group);
  }

  async createDeliveryRequest(
    request: DeliveryRequest,
    revision: DeliveryRequestRevision,
  ): Promise<void> {
    this.state.deliveryRequests.push(structuredClone(request));
    this.state.deliveryRequestRevisions.push(structuredClone(revision));
  }

  async findDeliveryRequest(id: string, includeDeleted = false): Promise<DeliveryRequest | null> {
    const request = this.state.deliveryRequests.find(
      (candidate) => candidate.id === id && (includeDeleted || !candidate.isDeleted),
    );
    return request ? structuredClone(request) : null;
  }

  async lockDeliveryRequest(id: string): Promise<DeliveryRequest | null> {
    return await this.findDeliveryRequest(id);
  }

  async listDeliveryRequests(query: DeliveryRequestListQuery): Promise<DeliveryRequestReadModel[]> {
    const organizationNameById = new Map(
      this.state.organizations
        .filter((organization) => !organization.isDeleted)
        .map((organization) => [organization.id, organization.name]),
    );
    return this.state.deliveryRequests
      .filter(
        (request) =>
          !request.isDeleted &&
          organizationNameById.has(request.organizationId) &&
          (!query.id || request.id === query.id) &&
          (!query.userId || request.userId === query.userId) &&
          (!query.organizationId || request.organizationId === query.organizationId) &&
          (!query.taskGroupId || request.taskGroupId === query.taskGroupId) &&
          (!query.status || request.status === query.status) &&
          beforeCursor(request, query.cursor),
      )
      .sort(comparePage)
      .slice(0, query.limit)
      .map((request) => ({
        request: structuredClone(request),
        organizationName: organizationNameById.get(request.organizationId)!,
      }));
  }

  async moveDeliveryRequest(
    id: string,
    taskGroupId: string,
    updatedAt: Date,
  ): Promise<DeliveryRequest | null> {
    const request = this.state.deliveryRequests.find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    if (!request) return null;
    request.taskGroupId = taskGroupId;
    request.updatedAt = updatedAt;
    return structuredClone(request);
  }

  async updateDeliveryRequestStatus(
    id: string,
    status: DeliveryRequest["status"],
    updatedAt: Date,
  ): Promise<DeliveryRequest | null> {
    const request = this.state.deliveryRequests.find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    if (!request) return null;
    request.status = status;
    request.updatedAt = updatedAt;
    return structuredClone(request);
  }

  async appendRevision(
    id: string,
    revision: DeliveryRequestRevision,
    snapshot: Pick<DeliveryRequest, "title" | "description" | "currentRevisionNumber">,
    updatedAt: Date,
  ): Promise<DeliveryRequest | null> {
    const request = this.state.deliveryRequests.find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    if (!request) return null;
    if (
      this.state.deliveryRequestRevisions.some(
        (candidate) =>
          candidate.deliveryRequestId === id &&
          candidate.revisionNumber === revision.revisionNumber,
      )
    ) {
      throw new Error("revision conflict");
    }
    this.state.deliveryRequestRevisions.push(structuredClone(revision));
    Object.assign(request, snapshot, { updatedAt });
    return structuredClone(request);
  }

  async listRevisions(
    deliveryRequestId: string,
    query: RevisionListQuery,
  ): Promise<DeliveryRequestRevision[]> {
    return this.state.deliveryRequestRevisions
      .filter(
        (revision) =>
          revision.deliveryRequestId === deliveryRequestId &&
          !revision.isDeleted &&
          (!query.beforeRevisionNumber || revision.revisionNumber < query.beforeRevisionNumber),
      )
      .sort((left, right) => right.revisionNumber - left.revisionNumber)
      .slice(0, query.limit)
      .map((revision) => structuredClone(revision));
  }

  async findRevision(
    deliveryRequestId: string,
    revisionNumber: number,
  ): Promise<DeliveryRequestRevision | null> {
    const revision = this.state.deliveryRequestRevisions.find(
      (candidate) =>
        candidate.deliveryRequestId === deliveryRequestId &&
        candidate.revisionNumber === revisionNumber &&
        !candidate.isDeleted,
    );
    return revision ? structuredClone(revision) : null;
  }
}
