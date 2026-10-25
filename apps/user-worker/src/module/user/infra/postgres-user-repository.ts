import { ActorType } from "@wayline/common/identity";
import { and, desc, eq, gt, inArray, isNotNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { PostgresClient } from "../../../platform/database/postgres-client";
import { userErrors } from "../domain/error";
import type { OAuthIdentity } from "../domain/oauth";
import type { UserRepository } from "../domain/repository";
import type { PasswordResetCreation } from "../domain/repository";
import {
  buildPasswordResetToken,
  passwordResetRateLimited,
  passwordResetWindowSeconds,
  type PasswordResetTokenRecord,
} from "../domain/password-reset";
import { refreshClockToleranceSeconds, sessionWatermarkId } from "../domain/session-watermark";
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
      return await this.database.withDatabase(
        async (database) =>
          await database.transaction(async (transaction) => {
            const rows = await transaction
              .update(table)
              .set({ ...patch, updatedAt: at })
              .where(and(eq(table.id, id), eq(table.isDeleted, false)))
              .returning();
            if (rows[0] && table === this.tables.hubUser && patch.email !== undefined) {
              const resets = this.tables.passwordResetToken;
              await transaction
                .update(resets)
                .set({ status: "revoked", updatedAt: at })
                .where(and(eq(resets.hubUserId, id), eq(resets.status, "pending")));
            }
            return rows[0] ?? null;
          }),
      );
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

  async findSessionRevokedAt(actorType: ActorType, actorId: string): Promise<Date | null> {
    return await this.database.withDatabase(async (database) => {
      const table = this.tables.refreshTokenRevocation;
      const rows = await database
        .select({ at: table.revokedAt })
        .from(table)
        .where(eq(table.tokenId, sessionWatermarkId(actorType, actorId)))
        .limit(1);
      return rows[0]?.at ?? null;
    });
  }

  async findPasswordResetRequestsSince(hubUserId: string, since: Date): Promise<Date[]> {
    return await this.database.withDatabase(async (database) => {
      const table = this.tables.passwordResetToken;
      const rows = await database
        .select({ at: table.createdAt })
        .from(table)
        .where(and(eq(table.hubUserId, hubUserId), gt(table.createdAt, since)));
      return rows.map((row) => row.at);
    });
  }

  async createPasswordReset(
    hubUserId: string,
    email: string,
    tokenHash: string,
  ): Promise<PasswordResetCreation> {
    return await this.database.withDatabase(
      async (database) =>
        await database.transaction(async (transaction) => {
          await transaction.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`password-reset:${hubUserId}`}, 0))`,
          );
          const users = await transaction
            .select()
            .from(this.tables.hubUser)
            .where(eq(this.tables.hubUser.id, hubUserId))
            .for("update");
          const user = users[0];
          if (
            !user ||
            user.isDeleted ||
            user.status !== "active" ||
            !user.passwordHash ||
            user.email.toLowerCase() !== email
          )
            return { outcome: "unavailable" };
          const clock = await transaction.execute<{ now: string }>(
            sql`select clock_timestamp() as now`,
          );
          const now = new Date(clock.rows[0]!.now);
          const table = this.tables.passwordResetToken;
          const requests = await transaction
            .select({ at: table.createdAt })
            .from(table)
            .where(
              and(
                eq(table.hubUserId, hubUserId),
                gt(table.createdAt, new Date(now.getTime() - passwordResetWindowSeconds * 1000)),
              ),
            );
          if (
            passwordResetRateLimited(
              requests.map((row) => row.at),
              now,
            )
          )
            return { outcome: "limited" };
          await transaction
            .update(table)
            .set({ status: "revoked", updatedAt: now })
            .where(and(eq(table.hubUserId, hubUserId), eq(table.status, "pending")));
          const token = buildPasswordResetToken(
            { id: crypto.randomUUID(), hubUserId, tokenHash },
            now,
          );
          await transaction.insert(table).values(token);
          return { outcome: "created", token };
        }),
    );
  }

  async recordPasswordResetDelivery(
    id: string,
    result: "sent" | "failed",
    at: Date,
  ): Promise<void> {
    await this.database.withDatabase(async (database) => {
      const table = this.tables.passwordResetToken;
      await database
        .update(table)
        .set({
          deliveryStatus: result,
          deliveryAttempts: sql`${table.deliveryAttempts} + 1`,
          updatedAt: at,
        })
        .where(eq(table.id, id));
    });
  }

  async findUsablePasswordReset(
    tokenHash: string,
    now: Date,
  ): Promise<PasswordResetTokenRecord | null> {
    return await this.database.withDatabase(async (database) => {
      const table = this.tables.passwordResetToken;
      const user = this.tables.hubUser;
      const rows = await database
        .select({ token: table })
        .from(table)
        .innerJoin(user, eq(table.hubUserId, user.id))
        .where(
          and(
            eq(table.tokenHash, tokenHash),
            eq(table.status, "pending"),
            gt(table.expiresAt, now),
            eq(user.status, "active"),
            eq(user.isDeleted, false),
            isNotNull(user.passwordHash),
          ),
        )
        .limit(1);
      return rows[0]?.token ?? null;
    });
  }

  async consumePasswordReset(
    tokenHash: string,
    passwordHash: string,
    refreshTtlSeconds: number,
  ): Promise<boolean> {
    return await this.database.withDatabase(
      async (database) =>
        await database.transaction(async (transaction) => {
          const table = this.tables.passwordResetToken;
          const candidates = await transaction
            .select({ hubUserId: table.hubUserId })
            .from(table)
            .where(eq(table.tokenHash, tokenHash))
            .limit(1);
          const hubUserId = candidates[0]?.hubUserId;
          if (!hubUserId) return false;
          await transaction.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`password-reset:${hubUserId}`}, 0))`,
          );
          const users = await transaction
            .select()
            .from(this.tables.hubUser)
            .where(eq(this.tables.hubUser.id, hubUserId))
            .for("update");
          const user = users[0];
          if (!user || user.isDeleted || user.status !== "active" || !user.passwordHash)
            return false;
          const clock = await transaction.execute<{ now: string }>(
            sql`select clock_timestamp() as now`,
          );
          const now = new Date(clock.rows[0]!.now);
          const consumed = await transaction
            .update(table)
            .set({ status: "consumed", consumedAt: now, updatedAt: now })
            .where(
              and(
                eq(table.tokenHash, tokenHash),
                eq(table.status, "pending"),
                gt(table.expiresAt, now),
              ),
            )
            .returning({ id: table.id });
          if (!consumed[0]) return false;
          await transaction
            .update(this.tables.hubUser)
            .set({ passwordHash, updatedAt: now })
            .where(eq(this.tables.hubUser.id, hubUserId));
          const watermark = this.tables.refreshTokenRevocation;
          const previous = await transaction
            .select({ at: watermark.revokedAt })
            .from(watermark)
            .where(eq(watermark.tokenId, sessionWatermarkId(ActorType.HubUser, hubUserId)))
            .limit(1);
          // 同秒再次重置也必须覆盖上次水印之后签发的整秒 iat。
          const revokedAt = new Date(
            Math.max(now.getTime(), previous[0] ? previous[0].at.getTime() + 1000 : 0),
          );
          await transaction
            .insert(watermark)
            .values({
              tokenId: sessionWatermarkId(ActorType.HubUser, hubUserId),
              actorType: ActorType.HubUser,
              actorId: hubUserId,
              revokedAt,
              expiresAt: new Date(
                revokedAt.getTime() + (refreshTtlSeconds + refreshClockToleranceSeconds + 1) * 1000,
              ),
            })
            .onConflictDoUpdate({
              target: watermark.tokenId,
              set: {
                revokedAt: sql`greatest(${watermark.revokedAt}, excluded.revoked_at)`,
                expiresAt: sql`greatest(${watermark.expiresAt}, excluded.expires_at)`,
              },
            });
          const sessions = this.tables.cliSession;
          await transaction
            .update(sessions)
            .set({
              status: "revoked",
              revokedAt: now,
              revokeReason: "password_reset",
              updatedAt: now,
            })
            .where(and(eq(sessions.hubUserId, hubUserId), eq(sessions.status, "active")));
          return true;
        }),
    );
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
