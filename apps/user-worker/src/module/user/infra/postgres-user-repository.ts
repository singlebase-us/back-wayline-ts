import { ActorType } from "@wayline/common/identity";
import { and, desc, eq, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import type { PostgresClient } from "../../../platform/database/postgres-client";
import { userErrors } from "../domain/error";
import type { OAuthIdentity } from "../domain/oauth";
import type { UserRepository } from "../domain/repository";
import type {
  AdminUserListQuery,
  AdminUserPatch,
  HubUserDirectoryEntry,
  HubUserListQuery,
  HubUserPatch,
  SoftDeleteUserResult,
} from "../domain/repository";
import {
  createUserTables,
  type ContactInfo,
  type RefreshTokenRevocation,
  type User,
} from "../domain/user";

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

  async listHubUsers(query: HubUserListQuery): Promise<User[]> {
    return await this.listUsers(this.tables.hubUser, query);
  }

  async findHubUsersByIds(ids: readonly string[]): Promise<HubUserDirectoryEntry[]> {
    if (ids.length === 0) return [];
    const table = this.tables.hubUser;
    return await this.database.withDatabase(
      async (database) =>
        await database
          .select({ id: table.id, username: table.username, avatarUri: table.avatarUri })
          .from(table)
          .where(and(eq(table.isDeleted, false), inArray(table.id, [...ids]))),
    );
  }

  async listAdminUsers(query: AdminUserListQuery): Promise<User[]> {
    return await this.listUsers(this.tables.adminUser, query);
  }

  private async listUsers(
    table: UserTable,
    query: AdminUserListQuery & { query?: string },
  ): Promise<User[]> {
    return await this.database.withDatabase(async (database) => {
      const conditions = [eq(table.isDeleted, false)];
      if (query.status) conditions.push(eq(table.status, query.status));
      if (query.query) {
        const pattern = `%${escapeLike(query.query.toLowerCase())}%`;
        conditions.push(
          sql`(lower(${table.username}) LIKE ${pattern} ESCAPE '\\' OR lower(${table.email}) LIKE ${pattern} ESCAPE '\\')`,
        );
      }
      if (query.cursor) {
        conditions.push(
          or(
            lt(table.createdAt, query.cursor.createdAt),
            and(eq(table.createdAt, query.cursor.createdAt), lt(table.id, query.cursor.id)),
          )!,
        );
      }
      return await database
        .select()
        .from(table)
        .where(and(...conditions))
        .orderBy(desc(table.createdAt), desc(table.id))
        .limit(query.limit);
    });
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

  async updateHubUser(id: string, patch: HubUserPatch, at: Date): Promise<User | null> {
    return await this.updateUser(this.tables.hubUser, id, patch, at);
  }

  async updateAdminUser(id: string, patch: AdminUserPatch, at: Date): Promise<User | null> {
    return await this.updateUser(this.tables.adminUser, id, patch, at);
  }

  private async updateUser(
    table: UserTable,
    id: string,
    patch: AdminUserPatch,
    at: Date,
  ): Promise<User | null> {
    try {
      return await this.database.withDatabase(async (database) => {
        const rows = await database
          .update(table)
          .set({ ...patch, updatedAt: at })
          .where(and(eq(table.id, id), eq(table.isDeleted, false)))
          .returning();
        return rows[0] ?? null;
      });
    } catch (error) {
      if (isPostgresError(error, "23505")) throw userErrors.emailAlreadyExists;
      throw error;
    }
  }

  async softDeleteHubUser(id: string, at: Date): Promise<SoftDeleteUserResult | null> {
    return await this.database.withDatabase(async (database) => {
      return await database.transaction(async (transaction) => {
        const changed = await transaction
          .update(this.tables.hubUser)
          .set({ isDeleted: true, updatedAt: at })
          .where(and(eq(this.tables.hubUser.id, id), eq(this.tables.hubUser.isDeleted, false)))
          .returning();
        if (changed[0]) {
          await transaction
            .update(this.tables.hubUserIdentity)
            .set({ isDeleted: true, updatedAt: at })
            .where(
              and(
                eq(this.tables.hubUserIdentity.hubUserId, id),
                eq(this.tables.hubUserIdentity.isDeleted, false),
              ),
            );
          return { user: changed[0], changed: true };
        }
        const existing = await transaction
          .select()
          .from(this.tables.hubUser)
          .where(eq(this.tables.hubUser.id, id))
          .limit(1);
        return existing[0] ? { user: existing[0], changed: false } : null;
      });
    });
  }

  async softDeleteAdminUser(id: string, at: Date): Promise<SoftDeleteUserResult | null> {
    return await this.database.withDatabase(async (database) => {
      const changed = await database
        .update(this.tables.adminUser)
        .set({ isDeleted: true, updatedAt: at })
        .where(and(eq(this.tables.adminUser.id, id), eq(this.tables.adminUser.isDeleted, false)))
        .returning();
      if (changed[0]) return { user: changed[0], changed: true };
      const existing = await database
        .select()
        .from(this.tables.adminUser)
        .where(eq(this.tables.adminUser.id, id))
        .limit(1);
      return existing[0] ? { user: existing[0], changed: false } : null;
    });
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

  async revokeRefreshToken(revocation: RefreshTokenRevocation): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database
        .delete(this.tables.refreshTokenRevocation)
        .where(lt(this.tables.refreshTokenRevocation.expiresAt, revocation.revokedAt));
      await database
        .insert(this.tables.refreshTokenRevocation)
        .values(revocation)
        .onConflictDoNothing({ target: this.tables.refreshTokenRevocation.tokenId });
    });
  }

  async isRefreshTokenRevoked(tokenId: string): Promise<boolean> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select({ tokenId: this.tables.refreshTokenRevocation.tokenId })
        .from(this.tables.refreshTokenRevocation)
        .where(eq(this.tables.refreshTokenRevocation.tokenId, tokenId))
        .limit(1);
      return rows.length > 0;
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

function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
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
