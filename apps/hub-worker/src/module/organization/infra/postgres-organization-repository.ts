import { and, asc, eq } from "drizzle-orm";
import type { PostgresClient } from "../../../platform/database/postgres-client";
import type { Organization } from "../domain/organization";
import type { OrganizationRepository } from "../domain/repository";
import { organizations } from "./organization-schema";

export class PostgresOrganizationRepository implements OrganizationRepository {
  constructor(private readonly database: PostgresClient) {}

  async findActiveByOwner(ownerHubUserId: string): Promise<Organization | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(organizations)
        .where(
          and(
            eq(organizations.ownerHubUserId, ownerHubUserId),
            eq(organizations.status, "active"),
            eq(organizations.isDeleted, false),
          ),
        )
        .orderBy(asc(organizations.createdAt))
        .limit(1);
      return rows[0] ?? null;
    });
  }
}
