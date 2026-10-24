import { and, desc, eq, lt, or } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import {
  organizationMemberships,
  organizations,
  type Organization,
  type OrganizationMembership,
} from "../domain/organization";
import type {
  OrganizationForUser,
  OrganizationListQuery,
  OrganizationMemberListQuery,
  OrganizationRepository,
  SoftDeleteOrganizationResult,
} from "../domain/repository";

export class PostgresOrganizationRepository implements OrganizationRepository {
  constructor(private readonly database: PostgresDatabaseProvider) {}

  async createOrganization(organization: Organization): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database.insert(organizations).values(organization);
    });
  }

  async createMembership(membership: OrganizationMembership): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database.insert(organizationMemberships).values(membership);
    });
  }

  async findById(id: string, includeDeleted = false): Promise<Organization | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(organizations)
        .where(
          includeDeleted
            ? eq(organizations.id, id)
            : and(eq(organizations.id, id), eq(organizations.isDeleted, false)),
        )
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async findMembership(
    organizationId: string,
    hubUserId: string,
  ): Promise<OrganizationMembership | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            eq(organizationMemberships.hubUserId, hubUserId),
            eq(organizationMemberships.isDeleted, false),
          ),
        )
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async listMembers(
    organizationId: string,
    query: OrganizationMemberListQuery,
  ): Promise<OrganizationMembership[]> {
    return await this.database.withDatabase(async (database) => {
      const conditions = [
        eq(organizationMemberships.organizationId, organizationId),
        eq(organizationMemberships.isDeleted, false),
      ];
      if (query.role) conditions.push(eq(organizationMemberships.role, query.role));
      const cursorCondition = membershipCursorCondition(query);
      if (cursorCondition) conditions.push(cursorCondition);
      return await database
        .select()
        .from(organizationMemberships)
        .where(and(...conditions))
        .orderBy(desc(organizationMemberships.createdAt), desc(organizationMemberships.id))
        .limit(query.limit);
    });
  }

  async listForUser(userId: string, query: OrganizationListQuery): Promise<OrganizationForUser[]> {
    return await this.database.withDatabase(async (database) => {
      const conditions = [
        eq(organizationMemberships.hubUserId, userId),
        eq(organizationMemberships.isDeleted, false),
        eq(organizations.isDeleted, false),
      ];
      if (query.status) conditions.push(eq(organizations.status, query.status));
      const cursorCondition = organizationCursorCondition(query);
      if (cursorCondition) conditions.push(cursorCondition);
      return await database
        .select({ organization: organizations, role: organizationMemberships.role })
        .from(organizationMemberships)
        .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
        .where(and(...conditions))
        .orderBy(desc(organizations.createdAt), desc(organizations.id))
        .limit(query.limit);
    });
  }

  async listAll(query: OrganizationListQuery): Promise<Organization[]> {
    return await this.database.withDatabase(async (database) => {
      const conditions = [eq(organizations.isDeleted, false)];
      if (query.status) conditions.push(eq(organizations.status, query.status));
      if (query.ownerHubUserId) {
        conditions.push(eq(organizations.ownerHubUserId, query.ownerHubUserId));
      }
      const cursorCondition = organizationCursorCondition(query);
      if (cursorCondition) conditions.push(cursorCondition);
      return await database
        .select()
        .from(organizations)
        .where(and(...conditions))
        .orderBy(desc(organizations.createdAt), desc(organizations.id))
        .limit(query.limit);
    });
  }

  async update(
    id: string,
    patch: Partial<Pick<Organization, "name" | "status">>,
    updatedAt: Date,
  ): Promise<Organization | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(organizations)
        .set({ ...patch, updatedAt })
        .where(and(eq(organizations.id, id), eq(organizations.isDeleted, false)))
        .returning();
      return rows[0] ?? null;
    });
  }

  async softDelete(id: string, updatedAt: Date): Promise<SoftDeleteOrganizationResult | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(organizations)
        .set({ isDeleted: true, updatedAt })
        .where(and(eq(organizations.id, id), eq(organizations.isDeleted, false)))
        .returning();
      const changed = rows[0];
      if (changed) return { organization: changed, changed: true };
      const existing = await database
        .select()
        .from(organizations)
        .where(eq(organizations.id, id))
        .limit(1);
      return existing[0] ? { organization: existing[0], changed: false } : null;
    });
  }
}

function organizationCursorCondition(query: OrganizationListQuery) {
  if (!query.cursor) return undefined;
  return or(
    lt(organizations.createdAt, query.cursor.createdAt),
    and(eq(organizations.createdAt, query.cursor.createdAt), lt(organizations.id, query.cursor.id)),
  );
}

function membershipCursorCondition(query: OrganizationMemberListQuery) {
  if (!query.cursor) return undefined;
  return or(
    lt(organizationMemberships.createdAt, query.cursor.createdAt),
    and(
      eq(organizationMemberships.createdAt, query.cursor.createdAt),
      lt(organizationMemberships.id, query.cursor.id),
    ),
  );
}
