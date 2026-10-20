import { and, asc, desc, eq, lt, or } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { organizations } from "../../organization/domain/organization";
import {
  deliveryRequestRevisions,
  deliveryRequests,
  taskGroups,
  type DeliveryRequest,
  type DeliveryRequestRevision,
  type TaskGroup,
} from "../domain/delivery-request";
import type {
  DeliveryRequestListQuery,
  DeliveryRequestReadModel,
  DeliveryRequestRepository,
  RevisionListQuery,
} from "../domain/repository";

export class PostgresDeliveryRequestRepository implements DeliveryRequestRepository {
  constructor(private readonly database: PostgresDatabaseProvider) {}

  async createGroup(group: TaskGroup): Promise<void> {
    await this.database.withDatabase(
      async (database) => void (await database.insert(taskGroups).values(group)),
    );
  }

  async listGroups(organizationId: string): Promise<TaskGroup[]> {
    return await this.database.withDatabase(
      async (database) =>
        await database
          .select()
          .from(taskGroups)
          .where(
            and(eq(taskGroups.organizationId, organizationId), eq(taskGroups.isDeleted, false)),
          )
          .orderBy(desc(taskGroups.isDefault), asc(taskGroups.createdAt), asc(taskGroups.id)),
    );
  }

  async findGroupById(id: string, includeDeleted = false): Promise<TaskGroup | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(taskGroups)
        .where(
          includeDeleted
            ? eq(taskGroups.id, id)
            : and(eq(taskGroups.id, id), eq(taskGroups.isDeleted, false)),
        )
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async findDefaultGroup(organizationId: string): Promise<TaskGroup | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(taskGroups)
        .where(
          and(
            eq(taskGroups.organizationId, organizationId),
            eq(taskGroups.isDefault, true),
            eq(taskGroups.isDeleted, false),
          ),
        )
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async lockGroup(id: string): Promise<TaskGroup | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(taskGroups)
        .where(and(eq(taskGroups.id, id), eq(taskGroups.isDeleted, false)))
        .for("update")
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async lockDefaultGroup(organizationId: string): Promise<TaskGroup | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(taskGroups)
        .where(
          and(
            eq(taskGroups.organizationId, organizationId),
            eq(taskGroups.isDefault, true),
            eq(taskGroups.isDeleted, false),
          ),
        )
        .for("update")
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async updateGroup(id: string, name: string, updatedAt: Date): Promise<TaskGroup | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(taskGroups)
        .set({ name, updatedAt })
        .where(and(eq(taskGroups.id, id), eq(taskGroups.isDeleted, false)))
        .returning();
      return rows[0] ?? null;
    });
  }

  async moveRequestsBetweenGroups(
    sourceGroupId: string,
    targetGroupId: string,
    updatedAt: Date,
  ): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database
        .update(deliveryRequests)
        .set({ taskGroupId: targetGroupId, updatedAt })
        .where(
          and(
            eq(deliveryRequests.taskGroupId, sourceGroupId),
            eq(deliveryRequests.isDeleted, false),
          ),
        );
    });
  }

  async softDeleteGroup(id: string, updatedAt: Date): Promise<TaskGroup | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(taskGroups)
        .set({ isDeleted: true, updatedAt })
        .where(and(eq(taskGroups.id, id), eq(taskGroups.isDeleted, false)))
        .returning();
      return rows[0] ?? null;
    });
  }

  async createDeliveryRequest(
    request: DeliveryRequest,
    revision: DeliveryRequestRevision,
  ): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database.insert(deliveryRequests).values(request);
      await database.insert(deliveryRequestRevisions).values(revision);
    });
  }

  async findDeliveryRequest(id: string, includeDeleted = false): Promise<DeliveryRequest | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(deliveryRequests)
        .where(
          includeDeleted
            ? eq(deliveryRequests.id, id)
            : and(eq(deliveryRequests.id, id), eq(deliveryRequests.isDeleted, false)),
        )
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async lockDeliveryRequest(id: string): Promise<DeliveryRequest | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(deliveryRequests)
        .where(and(eq(deliveryRequests.id, id), eq(deliveryRequests.isDeleted, false)))
        .for("update")
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async listDeliveryRequests(query: DeliveryRequestListQuery): Promise<DeliveryRequestReadModel[]> {
    return await this.database.withDatabase(async (database) => {
      const conditions = [eq(deliveryRequests.isDeleted, false)];
      if (query.id) conditions.push(eq(deliveryRequests.id, query.id));
      if (query.userId) conditions.push(eq(deliveryRequests.userId, query.userId));
      if (query.organizationId) {
        conditions.push(eq(deliveryRequests.organizationId, query.organizationId));
      }
      if (query.taskGroupId) conditions.push(eq(deliveryRequests.taskGroupId, query.taskGroupId));
      if (query.status) conditions.push(eq(deliveryRequests.status, query.status));
      if (query.cursor) {
        conditions.push(
          or(
            lt(deliveryRequests.createdAt, query.cursor.createdAt),
            and(
              eq(deliveryRequests.createdAt, query.cursor.createdAt),
              lt(deliveryRequests.id, query.cursor.id),
            ),
          )!,
        );
      }
      const rows = await database
        .select({ request: deliveryRequests, organizationName: organizations.name })
        .from(deliveryRequests)
        .innerJoin(organizations, eq(deliveryRequests.organizationId, organizations.id))
        .where(and(...conditions, eq(organizations.isDeleted, false)))
        .orderBy(desc(deliveryRequests.createdAt), desc(deliveryRequests.id))
        .limit(query.limit);
      return rows;
    });
  }

  async moveDeliveryRequest(
    id: string,
    taskGroupId: string,
    updatedAt: Date,
  ): Promise<DeliveryRequest | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(deliveryRequests)
        .set({ taskGroupId, updatedAt })
        .where(and(eq(deliveryRequests.id, id), eq(deliveryRequests.isDeleted, false)))
        .returning();
      return rows[0] ?? null;
    });
  }

  async updateDeliveryRequestStatus(
    id: string,
    status: DeliveryRequest["status"],
    updatedAt: Date,
  ): Promise<DeliveryRequest | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(deliveryRequests)
        .set({ status, updatedAt })
        .where(and(eq(deliveryRequests.id, id), eq(deliveryRequests.isDeleted, false)))
        .returning();
      return rows[0] ?? null;
    });
  }

  async appendRevision(
    id: string,
    revision: DeliveryRequestRevision,
    snapshot: Pick<DeliveryRequest, "title" | "description" | "currentRevisionNumber">,
    updatedAt: Date,
  ): Promise<DeliveryRequest | null> {
    return await this.database.withDatabase(async (database) => {
      await database.insert(deliveryRequestRevisions).values(revision);
      const rows = await database
        .update(deliveryRequests)
        .set({ ...snapshot, updatedAt })
        .where(and(eq(deliveryRequests.id, id), eq(deliveryRequests.isDeleted, false)))
        .returning();
      return rows[0] ?? null;
    });
  }

  async listRevisions(
    deliveryRequestId: string,
    query: RevisionListQuery,
  ): Promise<DeliveryRequestRevision[]> {
    return await this.database.withDatabase(async (database) => {
      const conditions = [
        eq(deliveryRequestRevisions.deliveryRequestId, deliveryRequestId),
        eq(deliveryRequestRevisions.isDeleted, false),
      ];
      if (query.beforeRevisionNumber) {
        conditions.push(lt(deliveryRequestRevisions.revisionNumber, query.beforeRevisionNumber));
      }
      return await database
        .select()
        .from(deliveryRequestRevisions)
        .where(and(...conditions))
        .orderBy(desc(deliveryRequestRevisions.revisionNumber))
        .limit(query.limit);
    });
  }

  async findRevision(
    deliveryRequestId: string,
    revisionNumber: number,
  ): Promise<DeliveryRequestRevision | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(deliveryRequestRevisions)
        .where(
          and(
            eq(deliveryRequestRevisions.deliveryRequestId, deliveryRequestId),
            eq(deliveryRequestRevisions.revisionNumber, revisionNumber),
            eq(deliveryRequestRevisions.isDeleted, false),
          ),
        )
        .limit(1);
      return rows[0] ?? null;
    });
  }
}
