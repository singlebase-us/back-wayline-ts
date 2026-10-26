import { and, count, desc, eq, gt, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import {
  organizationInvitations,
  type InvitationAcceptance,
  type InvitationDeliveryStatus,
  type OrganizationInvitation,
} from "../domain/invitation";
import type { InvitationListQuery, InvitationRepository } from "../domain/repository";

export class PostgresOrganizationInvitationRepository implements InvitationRepository {
  constructor(private readonly database: PostgresDatabaseProvider) {}

  async create(invitation: OrganizationInvitation): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database.insert(organizationInvitations).values(invitation);
    });
  }

  async findById(id: string): Promise<OrganizationInvitation | null> {
    return await this.first(eq(organizationInvitations.id, id));
  }

  async findByTokenHash(tokenHash: string): Promise<OrganizationInvitation | null> {
    return await this.first(eq(organizationInvitations.tokenHash, tokenHash));
  }

  async findPendingByEmail(
    organizationId: string,
    email: string,
  ): Promise<OrganizationInvitation | null> {
    return await this.first(
      and(
        eq(organizationInvitations.organizationId, organizationId),
        eq(organizationInvitations.status, "pending"),
        sql`LOWER(${organizationInvitations.email}) = LOWER(${email})`,
      ),
    );
  }

  async list(
    organizationId: string,
    query: InvitationListQuery,
  ): Promise<OrganizationInvitation[]> {
    return await this.database.withDatabase(async (database) => {
      const conditions = [eq(organizationInvitations.organizationId, organizationId)];
      if (query.invitedBy) conditions.push(eq(organizationInvitations.invitedBy, query.invitedBy));
      if (query.status) conditions.push(eq(organizationInvitations.status, query.status));
      const cursorCondition = invitationCursorCondition(query);
      if (cursorCondition) conditions.push(cursorCondition);
      return await database
        .select()
        .from(organizationInvitations)
        .where(and(...conditions))
        .orderBy(desc(organizationInvitations.createdAt), desc(organizationInvitations.id))
        .limit(query.limit);
    });
  }

  async countCreatedSince(
    organizationId: string,
    since: Date,
    invitedBy?: string,
  ): Promise<number> {
    const conditions = [
      eq(organizationInvitations.organizationId, organizationId),
      gt(organizationInvitations.createdAt, since),
    ];
    if (invitedBy) conditions.push(eq(organizationInvitations.invitedBy, invitedBy));
    const rows = await this.database.withDatabase(
      async (database) =>
        await database
          .select({ total: count() })
          .from(organizationInvitations)
          .where(and(...conditions)),
    );
    return rows[0]?.total ?? 0;
  }

  async accept(
    id: string,
    patch: InvitationAcceptance["patch"],
  ): Promise<OrganizationInvitation | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(organizationInvitations)
        .set(patch)
        .where(
          and(eq(organizationInvitations.id, id), eq(organizationInvitations.status, "pending")),
        )
        .returning();
      return rows[0] ?? null;
    });
  }

  async revoke(id: string, updatedAt: Date): Promise<OrganizationInvitation | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(organizationInvitations)
        .set({ status: "revoked", updatedAt })
        .where(
          and(
            eq(organizationInvitations.id, id),
            inArray(organizationInvitations.status, ["pending", "expired"]),
          ),
        )
        .returning();
      return rows[0] ?? null;
    });
  }

  async markExpired(id: string, updatedAt: Date): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database
        .update(organizationInvitations)
        .set({ status: "expired", updatedAt })
        .where(
          and(
            eq(organizationInvitations.id, id),
            eq(organizationInvitations.status, "pending"),
            lt(organizationInvitations.expiresAt, updatedAt),
          ),
        );
    });
  }

  async markOpened(id: string, openedAt: Date): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database
        .update(organizationInvitations)
        .set({ firstOpenedAt: openedAt })
        .where(
          and(
            eq(organizationInvitations.id, id),
            sql`${organizationInvitations.firstOpenedAt} IS NULL`,
          ),
        );
    });
  }

  async recordDelivery(
    id: string,
    deliveryStatus: InvitationDeliveryStatus,
    sentAt: Date | null,
    updatedAt: Date,
  ): Promise<OrganizationInvitation | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(organizationInvitations)
        .set({
          deliveryStatus,
          sentAt,
          deliveryAttempts: sql`${organizationInvitations.deliveryAttempts} + 1`,
          updatedAt,
        })
        .where(eq(organizationInvitations.id, id))
        .returning();
      return rows[0] ?? null;
    });
  }

  private async first(condition: SQL | undefined): Promise<OrganizationInvitation | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database.select().from(organizationInvitations).where(condition).limit(1);
      return rows[0] ?? null;
    });
  }
}

function invitationCursorCondition(query: InvitationListQuery) {
  if (!query.cursor) return undefined;
  return or(
    lt(organizationInvitations.createdAt, query.cursor.createdAt),
    and(
      eq(organizationInvitations.createdAt, query.cursor.createdAt),
      lt(organizationInvitations.id, query.cursor.id),
    ),
  );
}
