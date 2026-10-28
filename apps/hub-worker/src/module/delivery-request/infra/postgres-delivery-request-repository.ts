import { and, asc, desc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { organizations } from "../../organization/domain/organization";
import {
  deliveryRequests,
  taskGroups,
  type DeliveryRequest,
  type TaskGroup,
} from "../domain/delivery-request";
import { deliveryRequestChanges } from "../domain/workflow";
import type {
  DeliveryRequestListQuery,
  DeliveryRequestReadModel,
  DeliveryRequestRepository,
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

  async createDeliveryRequest(request: DeliveryRequest): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database.insert(deliveryRequests).values(request);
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
      if (query.openChangeStatus === "open") {
        conditions.push(isNotNull(deliveryRequestChanges.id));
      } else if (query.openChangeStatus) {
        conditions.push(eq(deliveryRequestChanges.status, query.openChangeStatus));
      }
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
        .select({
          request: deliveryRequests,
          organizationName: organizations.name,
          openChangeId: deliveryRequestChanges.id,
          openChangeStatus: deliveryRequestChanges.status,
          openChangeUserConfirmedVersionId: deliveryRequestChanges.userConfirmedVersionId,
          openChangeAdminConfirmedVersionId: deliveryRequestChanges.adminConfirmedVersionId,
          openChangeUpdatedAt: deliveryRequestChanges.updatedAt,
        })
        .from(deliveryRequests)
        .innerJoin(organizations, eq(deliveryRequests.organizationId, organizations.id))
        .leftJoin(
          deliveryRequestChanges,
          and(
            eq(deliveryRequestChanges.deliveryRequestId, deliveryRequests.id),
            inArray(deliveryRequestChanges.status, ["waiting_review", "changes_requested"]),
          ),
        )
        .where(and(...conditions, eq(organizations.isDeleted, false)))
        .orderBy(desc(deliveryRequests.createdAt), desc(deliveryRequests.id))
        .limit(query.limit);
      return rows.map((row) => ({
        request: row.request,
        organizationName: row.organizationName,
        openChange: mapOpenChange(row),
      }));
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
        .set({ taskGroupId, updatedAt, lockVersion: sql`${deliveryRequests.lockVersion} + 1` })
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
        .set({ status, updatedAt, lockVersion: sql`${deliveryRequests.lockVersion} + 1` })
        .where(and(eq(deliveryRequests.id, id), eq(deliveryRequests.isDeleted, false)))
        .returning();
      return rows[0] ?? null;
    });
  }

  async updateDeliveryRequestContent(
    id: string,
    content: Pick<DeliveryRequest, "title" | "description">,
    updatedAt: Date,
  ): Promise<DeliveryRequest | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(deliveryRequests)
        .set({ ...content, updatedAt, lockVersion: sql`${deliveryRequests.lockVersion} + 1` })
        .where(and(eq(deliveryRequests.id, id), eq(deliveryRequests.isDeleted, false)))
        .returning();
      return rows[0] ?? null;
    });
  }
}

function mapOpenChange(row: {
  openChangeId: string | null;
  openChangeStatus: "waiting_review" | "changes_requested" | "applied" | "withdrawn" | null;
  openChangeUserConfirmedVersionId: string | null;
  openChangeAdminConfirmedVersionId: string | null;
  openChangeUpdatedAt: Date | null;
}): DeliveryRequestReadModel["openChange"] {
  if (row.openChangeId === null) return null;
  if (
    (row.openChangeStatus !== "waiting_review" && row.openChangeStatus !== "changes_requested") ||
    row.openChangeUpdatedAt === null
  ) {
    throw new Error("open Delivery Request change projection is invalid");
  }
  return {
    id: row.openChangeId,
    status: row.openChangeStatus,
    userConfirmed: row.openChangeUserConfirmedVersionId !== null,
    adminConfirmed: row.openChangeAdminConfirmedVersionId !== null,
    updatedAt: row.openChangeUpdatedAt,
  };
}
