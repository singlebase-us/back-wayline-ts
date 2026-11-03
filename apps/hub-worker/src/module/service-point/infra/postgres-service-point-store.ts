import { and, desc, eq, lt, or, sql, type SQL } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { taskNodeIdentities } from "../../task-execution/domain/task-execution";
import {
  servicePointAccounts,
  servicePointLedgerEntries,
  type ServicePointAccount,
  type ServicePointLedgerEntry,
} from "../domain/service-point";
import type {
  LedgerEntryQuery,
  LedgerEntryRow,
  NodeDeductionTotal,
  ServicePointStore,
  TaskNodeIdentityRef,
} from "../domain/store";

export class PostgresServicePointStore implements ServicePointStore {
  constructor(private readonly database: PostgresDatabaseProvider) {}

  async findAccount(organizationId: string): Promise<ServicePointAccount | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(servicePointAccounts)
        .where(eq(servicePointAccounts.organizationId, organizationId))
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async lockAccount(organizationId: string, now: Date): Promise<ServicePointAccount> {
    return await this.database.withDatabase(async (database) => {
      await database
        .insert(servicePointAccounts)
        .values({ organizationId, createdAt: now, updatedAt: now })
        .onConflictDoNothing({ target: servicePointAccounts.organizationId });
      const rows = await database
        .select()
        .from(servicePointAccounts)
        .where(eq(servicePointAccounts.organizationId, organizationId))
        .for("update")
        .limit(1);
      return rows[0]!;
    });
  }

  async updateAccount(account: ServicePointAccount): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database
        .update(servicePointAccounts)
        .set({
          balancePoints: account.balancePoints,
          lockVersion: account.lockVersion,
          updatedAt: account.updatedAt,
        })
        .where(eq(servicePointAccounts.organizationId, account.organizationId));
    });
  }

  async appendEntry(entry: ServicePointLedgerEntry): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database.insert(servicePointLedgerEntries).values(entry);
    });
  }

  async listEntries(query: LedgerEntryQuery): Promise<LedgerEntryRow[]> {
    const conditions: SQL[] = [];
    if (query.organizationId)
      conditions.push(eq(servicePointLedgerEntries.organizationId, query.organizationId));
    if (query.deliveryRequestId)
      conditions.push(eq(servicePointLedgerEntries.deliveryRequestId, query.deliveryRequestId));
    if (query.taskNodeId)
      conditions.push(eq(servicePointLedgerEntries.taskNodeId, query.taskNodeId));
    if (query.kind) conditions.push(eq(servicePointLedgerEntries.kind, query.kind));
    if (query.cursor) {
      conditions.push(
        or(
          lt(servicePointLedgerEntries.createdAt, query.cursor.createdAt),
          and(
            eq(servicePointLedgerEntries.createdAt, query.cursor.createdAt),
            lt(servicePointLedgerEntries.id, query.cursor.id),
          ),
        )!,
      );
    }
    return await this.database.withDatabase(async (database) =>
      database
        .select({ entry: servicePointLedgerEntries, nodeRef: taskNodeIdentities.nodeRef })
        .from(servicePointLedgerEntries)
        .leftJoin(
          taskNodeIdentities,
          eq(servicePointLedgerEntries.taskNodeId, taskNodeIdentities.id),
        )
        .where(and(...conditions))
        .orderBy(desc(servicePointLedgerEntries.createdAt), desc(servicePointLedgerEntries.id))
        .limit(query.limit),
    );
  }

  async findNodeIdentity(
    deliveryRequestId: string,
    nodeRef: string,
  ): Promise<TaskNodeIdentityRef | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select({ id: taskNodeIdentities.id, nodeRef: taskNodeIdentities.nodeRef })
        .from(taskNodeIdentities)
        .where(
          and(
            eq(taskNodeIdentities.deliveryRequestId, deliveryRequestId),
            eq(taskNodeIdentities.nodeRef, nodeRef),
          ),
        )
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async sumDeductedMinutes(taskNodeId: string): Promise<number> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select({
          minutes: sql<string>`COALESCE(SUM(${servicePointLedgerEntries.workMinutes}), 0)`,
        })
        .from(servicePointLedgerEntries)
        .where(
          and(
            eq(servicePointLedgerEntries.taskNodeId, taskNodeId),
            eq(servicePointLedgerEntries.kind, "task_deduction"),
          ),
        );
      return Number(rows[0]?.minutes ?? 0);
    });
  }

  async sumDeductionsByNode(deliveryRequestId: string): Promise<Map<string, NodeDeductionTotal>> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select({
          nodeRef: taskNodeIdentities.nodeRef,
          minutes: sql<string>`SUM(${servicePointLedgerEntries.workMinutes})`,
          points: sql<string>`-SUM(${servicePointLedgerEntries.points})`,
        })
        .from(servicePointLedgerEntries)
        .innerJoin(
          taskNodeIdentities,
          eq(servicePointLedgerEntries.taskNodeId, taskNodeIdentities.id),
        )
        .where(
          and(
            eq(servicePointLedgerEntries.deliveryRequestId, deliveryRequestId),
            eq(servicePointLedgerEntries.kind, "task_deduction"),
          ),
        )
        .groupBy(taskNodeIdentities.nodeRef);
      return new Map(
        rows.map((row) => [
          row.nodeRef,
          { minutes: Number(row.minutes), points: Number(row.points) },
        ]),
      );
    });
  }
}
