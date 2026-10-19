import { and, eq, sql, type SQL } from "drizzle-orm";
import type { PostgresClient } from "../../../platform/database/postgres-client";
import { userErrors } from "../domain/errors";
import type { UserRepository } from "../domain/repository";
import type { ActorType, User } from "../domain/user";
import { createUserTables } from "./user-schema";

type UserTable = ReturnType<typeof createUserTables>["hubUser"];
type UserRow = UserTable["$inferSelect"];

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

  async recordLogin(actorType: ActorType, id: string, at: Date, ip: string): Promise<void> {
    const table = actorType === "admin" ? this.tables.adminUser : this.tables.hubUser;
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
        await database.insert(table).values({
          id: user.id,
          username: user.username,
          email: user.email,
          passwordHash: user.passwordHash,
          status: user.status,
        });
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
      return rows[0] ? mapUser(rows[0]) : null;
    });
  }
}

function mapUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    passwordHash: row.passwordHash ?? "",
    status: row.status,
    ...(row.lastLoginAt ? { lastLoginAt: row.lastLoginAt } : {}),
    ...(row.lastLoginIp ? { lastLoginIp: row.lastLoginIp } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function isPostgresError(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
