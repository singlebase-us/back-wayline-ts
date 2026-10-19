import { ActorType } from "@wayline/common/identity";
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { PostgresClient } from "../../../platform/database/postgres-client";
import { userErrors } from "../domain/error";
import type { OAuthIdentity } from "../domain/oauth";
import type { UserRepository } from "../domain/repository";
import { createUserTables, type ContactInfo, type User } from "../domain/user";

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

  async resolveHubUserByOAuthIdentity(identity: OAuthIdentity, newUser: User): Promise<User> {
    try {
      return await this.database.withDatabase(
        async (database) =>
          await database.transaction(async (transaction) => {
            const lockKeys = [
              `oauth-identity:${identity.provider}:${identity.subject}`,
              `oauth-email:${identity.email}`,
            ].sort();
            for (const lockKey of lockKeys) {
              await transaction.execute(
                sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`,
              );
            }

            const linked = await transaction
              .select({ user: this.tables.hubUser })
              .from(this.tables.hubUserIdentity)
              .innerJoin(
                this.tables.hubUser,
                eq(this.tables.hubUser.id, this.tables.hubUserIdentity.hubUserId),
              )
              .where(
                and(
                  eq(this.tables.hubUserIdentity.provider, identity.provider),
                  eq(this.tables.hubUserIdentity.providerSubject, identity.subject),
                  eq(this.tables.hubUserIdentity.isDeleted, false),
                  eq(this.tables.hubUser.isDeleted, false),
                ),
              )
              .limit(1);
            if (linked[0]) return linked[0].user;

            const matchingUsers = await transaction
              .select()
              .from(this.tables.hubUser)
              .where(
                and(
                  sql`lower(${this.tables.hubUser.email}) = ${identity.email}`,
                  eq(this.tables.hubUser.isDeleted, false),
                ),
              )
              .limit(1);
            const user = matchingUsers[0] ?? newUser;
            if (!matchingUsers[0]) await transaction.insert(this.tables.hubUser).values(newUser);

            await transaction.insert(this.tables.hubUserIdentity).values({
              id: crypto.randomUUID(),
              hubUserId: user.id,
              provider: identity.provider,
              providerSubject: identity.subject,
              isDeleted: false,
              createdAt: newUser.createdAt,
              updatedAt: newUser.updatedAt,
            });
            return user;
          }),
      );
    } catch (error) {
      if (isPostgresError(error, "23505")) throw userErrors.emailAlreadyExists;
      throw error;
    }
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

  async updateHubUserContactInfo(
    id: string,
    contactInfo: ContactInfo,
    at: Date,
  ): Promise<User | null> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(this.tables.hubUser)
        .set({ contactInfo, updatedAt: at })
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
