import { and, eq, inArray } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { developerProfiles } from "../domain/developer-profile";
import type { DeveloperEligibility } from "../domain/eligibility";

export class PostgresDeveloperEligibility implements DeveloperEligibility {
  constructor(private readonly database: PostgresDatabaseProvider) {}

  async allAssignable(developerProfileIds: string[]): Promise<boolean> {
    const uniqueIds = [...new Set(developerProfileIds)];
    if (uniqueIds.length === 0) return true;
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select({ id: developerProfiles.id })
        .from(developerProfiles)
        .where(
          and(inArray(developerProfiles.id, uniqueIds), eq(developerProfiles.isDeleted, false)),
        );
      return rows.length === uniqueIds.length;
    });
  }
}
