import { ActorType } from "@wayline/common/identity";
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { PostgresClient } from "../../../platform/database/postgres-client";
import { userErrors } from "../domain/error";
import type { UserRepository } from "../domain/repository";
import { createUserTables, type User } from "../domain/user";

type UserTable = ReturnType<typeof createUserTables>["hubUser"];
export class PostgresUserRepository implements UserRepository {
  private readonly tables: ReturnType<typeof createUserTables>;

  constructor(
    private readonly database: PostgresClient,
    schema = "user",
  ) {
    this.tables = createUserTables(schema);
  }

  async createHubUser(user: User): Promise<void> {
    await this.create(this.tables.hubUser, user);
  }

  async createAdminUser(user: User): Promise<void> {
    await this.create(this.tables.adminUser, user);
  }

  async findHubUserById(id: string): Promise<User | null> {
    return await this.find(this.tables.hubUser, (table) => eq(table.id, id));
  }

  async findHubUserByEmail(email: string): Promise<User | null> {
    return await this.find(this.tables.hubUser, (table) => sql`lower(${table.email}) = ${email}`);
  }

  async findAdminUserById(id: string): Promise<User | null> {
    return await this.find(this.tables.adminUser, (table) => eq(table.id, id));
  }

  async findAdminUserByEmail(email: string): Promise<User | null> {
    return await this.find(this.tables.adminUser, (table) => sql`lower(${table.email}) = ${email}`);
  }

  async updateHubUserAvatar(id: string, avatarUri: string, at: Date): Promise<User | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(this.tables.hubUser)
        .set({ avatarUri, updatedAt: at })
        .where(and(eq(this.tables.hubUser.id, id), eq(this.tables.hubUser.isDeleted, false)))
        .returning();
      return rows[0] ?? null;
    });
  }

  async recordLogin(actorType: ActorType, id: string, at: Date, ip: string): Promise<void> {
    const table = actorType === ActorType.AdminUser ? this.tables.adminUser : this.tables.hubUser;
    await this.database.withDatabase(async (database) => {
      await database
        .update(table)
        .set({
          lastLoginAt: at,
          updatedAt: at,
          ...(ip === "" ? {} : { lastLoginIp: ip }),
        })
        .where(and(eq(table.id, id), eq(table.isDeleted, false)));
    });
  }

  private async create(table: UserTable, user: User): Promise<void> {
    try {
      await this.database.withDatabase(async (database) => {
        await database.insert(table).values(user);
      });
    } catch (error) {
      if (isPostgresError(error, "23505")) throw userErrors.emailAlreadyExists;
      throw error;
    }
  }

  private async find(table: UserTable, predicate: (table: UserTable) => SQL): Promise<User | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(table)
        .where(and(predicate(table), eq(table.isDeleted, false)))
        .limit(1);
      return rows[0] ?? null;
    });
  }
}

export function isPostgresError(error: unknown, code: string): boolean {
  const visited = new Set<unknown>();
  let candidate = error;
  while (typeof candidate === "object" && candidate !== null && !visited.has(candidate)) {
    if ("code" in candidate && candidate.code === code) return true;
    visited.add(candidate);
    candidate = "cause" in candidate ? candidate.cause : null;
  }
  return false;
}
