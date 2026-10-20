import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import {
  developerProfiles,
  type DeveloperProfile,
  type DeveloperProfilePatch,
} from "../domain/developer-profile";
import type {
  DeveloperProfileListQuery,
  DeveloperProfileRepository,
  SoftDeleteDeveloperProfileResult,
} from "../domain/repository";

export class PostgresDeveloperProfileRepository implements DeveloperProfileRepository {
  constructor(private readonly database: PostgresDatabaseProvider) {}

  async create(profile: DeveloperProfile): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database.insert(developerProfiles).values(profile);
    });
  }

  async findById(id: string): Promise<DeveloperProfile | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(developerProfiles)
        .where(and(eq(developerProfiles.id, id), eq(developerProfiles.isDeleted, false)))
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async findByIds(ids: string[]): Promise<DeveloperProfile[]> {
    if (ids.length === 0) return [];
    return await this.database.withDatabase(async (database) => {
      return await database
        .select()
        .from(developerProfiles)
        .where(and(inArray(developerProfiles.id, ids), eq(developerProfiles.isDeleted, false)));
    });
  }

  async list(query: DeveloperProfileListQuery): Promise<DeveloperProfile[]> {
    return await this.database.withDatabase(async (database) => {
      const conditions = [eq(developerProfiles.isDeleted, false)];
      if (query.query) {
        const pattern = `%${escapeLike(query.query.toLowerCase())}%`;
        conditions.push(sql`lower(${developerProfiles.name}) LIKE ${pattern} ESCAPE '\\'`);
      }
      if (query.cursor) {
        conditions.push(
          or(
            lt(developerProfiles.createdAt, query.cursor.createdAt),
            and(
              eq(developerProfiles.createdAt, query.cursor.createdAt),
              lt(developerProfiles.id, query.cursor.id),
            ),
          )!,
        );
      }
      return await database
        .select()
        .from(developerProfiles)
        .where(and(...conditions))
        .orderBy(desc(developerProfiles.createdAt), desc(developerProfiles.id))
        .limit(query.limit);
    });
  }

  async update(
    id: string,
    patch: DeveloperProfilePatch,
    updatedAt: Date,
  ): Promise<DeveloperProfile | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(developerProfiles)
        .set({ ...patch, updatedAt })
        .where(and(eq(developerProfiles.id, id), eq(developerProfiles.isDeleted, false)))
        .returning();
      return rows[0] ?? null;
    });
  }

  async softDelete(id: string, updatedAt: Date): Promise<SoftDeleteDeveloperProfileResult | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(developerProfiles)
        .set({ isDeleted: true, updatedAt })
        .where(and(eq(developerProfiles.id, id), eq(developerProfiles.isDeleted, false)))
        .returning();
      if (rows[0]) return { profile: rows[0], changed: true };
      const existing = await database
        .select()
        .from(developerProfiles)
        .where(eq(developerProfiles.id, id))
        .limit(1);
      return existing[0] ? { profile: existing[0], changed: false } : null;
    });
  }
}

function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}
