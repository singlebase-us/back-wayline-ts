import { and, eq, gt, sql } from "drizzle-orm";
import type { PostgresClient } from "../../../platform/database/postgres-client";
import { createUserTables } from "../../user/domain/user";
import type {
  CliAuthRepository,
  DeviceDecisionOutcome,
  DeviceExchangeResult,
  SessionRotationResult,
} from "../domain/repository";

export class PostgresCliAuthRepository implements CliAuthRepository {
  private readonly tables: ReturnType<typeof createUserTables>;

  constructor(
    private readonly database: PostgresClient,
    schema = "user",
  ) {
    this.tables = createUserTables(schema);
  }

  async createDeviceAuthorization(
    authorization: Parameters<CliAuthRepository["createDeviceAuthorization"]>[0],
  ): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database.insert(this.tables.cliDeviceAuthorization).values(authorization);
    });
  }

  async findPendingDeviceAuthorization(userCodeHash: string, now: Date) {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(this.tables.cliDeviceAuthorization)
        .where(
          and(
            eq(this.tables.cliDeviceAuthorization.userCodeHash, userCodeHash),
            eq(this.tables.cliDeviceAuthorization.status, "pending"),
            gt(this.tables.cliDeviceAuthorization.expiresAt, now),
          ),
        )
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async decideDeviceAuthorization(
    input: Parameters<CliAuthRepository["decideDeviceAuthorization"]>[0],
  ): Promise<DeviceDecisionOutcome> {
    return await this.database.withDatabase(
      async (database) =>
        await database.transaction(async (transaction) => {
          const rows = await transaction
            .select()
            .from(this.tables.cliDeviceAuthorization)
            .where(eq(this.tables.cliDeviceAuthorization.userCodeHash, input.userCodeHash))
            .limit(1)
            .for("update");
          const authorization = rows[0];
          if (!authorization) return "invalid";
          if (authorization.expiresAt <= input.now) {
            if (authorization.status === "pending") {
              await transaction
                .update(this.tables.cliDeviceAuthorization)
                .set({ status: "expired", updatedAt: input.now })
                .where(eq(this.tables.cliDeviceAuthorization.id, authorization.id));
            }
            return "expired";
          }
          if (authorization.status !== "pending") return "already_decided";
          const approved = input.decision === "approve";
          await transaction
            .update(this.tables.cliDeviceAuthorization)
            .set({
              status: approved ? "approved" : "denied",
              hubUserId: input.hubUserId,
              approvedAt: approved ? input.now : null,
              deniedAt: approved ? null : input.now,
              updatedAt: input.now,
            })
            .where(eq(this.tables.cliDeviceAuthorization.id, authorization.id));
          return "success";
        }),
    );
  }

  async exchangeDeviceAuthorization(
    input: Parameters<CliAuthRepository["exchangeDeviceAuthorization"]>[0],
  ): Promise<DeviceExchangeResult> {
    return await this.database.withDatabase(
      async (database) =>
        await database.transaction(async (transaction) => {
          const rows = await transaction
            .select()
            .from(this.tables.cliDeviceAuthorization)
            .where(eq(this.tables.cliDeviceAuthorization.id, input.authorizationId))
            .limit(1)
            .for("update");
          const authorization = rows[0];
          if (!authorization || authorization.deviceCodeHash !== input.deviceCodeHash) {
            return { outcome: "invalid" };
          }
          if (authorization.expiresAt <= input.now) {
            if (authorization.status !== "consumed") {
              await transaction
                .update(this.tables.cliDeviceAuthorization)
                .set({ status: "expired", updatedAt: input.now })
                .where(eq(this.tables.cliDeviceAuthorization.id, authorization.id));
            }
            return { outcome: "expired" };
          }
          if (authorization.status === "pending") {
            const nextAllowedAt = authorization.lastPolledAt
              ? authorization.lastPolledAt.getTime() + authorization.pollIntervalSeconds * 1000
              : 0;
            const tooSoon = input.now.getTime() < nextAllowedAt;
            await transaction
              .update(this.tables.cliDeviceAuthorization)
              .set({
                lastPolledAt: input.now,
                pollIntervalSeconds: tooSoon
                  ? authorization.pollIntervalSeconds + 5
                  : authorization.pollIntervalSeconds,
                updatedAt: input.now,
              })
              .where(eq(this.tables.cliDeviceAuthorization.id, authorization.id));
            return { outcome: tooSoon ? "slow_down" : "pending" };
          }
          if (authorization.status === "denied") return { outcome: "denied" };
          if (authorization.status === "expired") return { outcome: "expired" };
          if (authorization.status === "consumed" || !authorization.hubUserId) {
            return { outcome: "invalid" };
          }
          const users = await transaction
            .select({ id: this.tables.hubUser.id })
            .from(this.tables.hubUser)
            .where(
              and(
                eq(this.tables.hubUser.id, authorization.hubUserId),
                eq(this.tables.hubUser.status, "active"),
                eq(this.tables.hubUser.isDeleted, false),
              ),
            )
            .limit(1);
          if (!users[0]) return { outcome: "invalid" };
          const session = {
            ...input.session,
            hubUserId: authorization.hubUserId,
            clientId: authorization.clientId,
            displayName: authorization.deviceName,
          };
          await transaction.insert(this.tables.cliSession).values(session);
          await transaction
            .update(this.tables.cliDeviceAuthorization)
            .set({ status: "consumed", consumedAt: input.now, updatedAt: input.now })
            .where(eq(this.tables.cliDeviceAuthorization.id, authorization.id));
          return { outcome: "success", session };
        }),
    );
  }

  async rotateSession(
    input: Parameters<CliAuthRepository["rotateSession"]>[0],
  ): Promise<SessionRotationResult> {
    return await this.database.withDatabase(
      async (database) =>
        await database.transaction(async (transaction) => {
          const rows = await transaction
            .select()
            .from(this.tables.cliSession)
            .where(eq(this.tables.cliSession.id, input.sessionId))
            .limit(1)
            .for("update");
          const session = rows[0];
          if (!session) return { outcome: "invalid" };
          if (session.refreshTokenHash !== input.currentRefreshTokenHash) {
            if (session.status === "active") {
              await transaction
                .update(this.tables.cliSession)
                .set({
                  status: "revoked",
                  revokedAt: input.now,
                  revokeReason: "refresh_token_reuse",
                  updatedAt: input.now,
                })
                .where(eq(this.tables.cliSession.id, session.id));
            }
            return { outcome: "replayed" };
          }
          if (
            session.status !== "active" ||
            session.absoluteExpiresAt <= input.now ||
            session.idleExpiresAt <= input.now
          ) {
            if (session.status === "active") {
              await transaction
                .update(this.tables.cliSession)
                .set({ status: "expired", updatedAt: input.now })
                .where(eq(this.tables.cliSession.id, session.id));
            }
            return { outcome: "expired" };
          }
          const users = await transaction
            .select({ id: this.tables.hubUser.id })
            .from(this.tables.hubUser)
            .where(
              and(
                eq(this.tables.hubUser.id, session.hubUserId),
                eq(this.tables.hubUser.status, "active"),
                eq(this.tables.hubUser.isDeleted, false),
              ),
            )
            .limit(1);
          if (!users[0]) {
            await transaction
              .update(this.tables.cliSession)
              .set({
                status: "revoked",
                revokedAt: input.now,
                revokeReason: "user_unavailable",
                updatedAt: input.now,
              })
              .where(eq(this.tables.cliSession.id, session.id));
            return { outcome: "invalid" };
          }
          const proposedIdleExpiry = new Date(input.now.getTime() + input.idleTtlSeconds * 1000);
          const idleExpiresAt =
            proposedIdleExpiry < session.absoluteExpiresAt
              ? proposedIdleExpiry
              : session.absoluteExpiresAt;
          const updatedRows = await transaction
            .update(this.tables.cliSession)
            .set({
              refreshTokenHash: input.nextRefreshTokenHash,
              refreshGeneration: sql`${this.tables.cliSession.refreshGeneration} + 1`,
              idleExpiresAt,
              lastUsedAt: input.now,
              updatedAt: input.now,
            })
            .where(eq(this.tables.cliSession.id, session.id))
            .returning();
          return { outcome: "success", session: updatedRows[0]! };
        }),
    );
  }

  async findSession(id: string, hubUserId: string) {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(this.tables.cliSession)
        .where(
          and(eq(this.tables.cliSession.id, id), eq(this.tables.cliSession.hubUserId, hubUserId)),
        )
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async revokeSession(id: string, hubUserId: string, now: Date, reason: string): Promise<boolean> {
    return await this.database.withDatabase(async (database) => {
      const rows = await database
        .update(this.tables.cliSession)
        .set({ status: "revoked", revokedAt: now, revokeReason: reason, updatedAt: now })
        .where(
          and(
            eq(this.tables.cliSession.id, id),
            eq(this.tables.cliSession.hubUserId, hubUserId),
            eq(this.tables.cliSession.status, "active"),
          ),
        )
        .returning({ id: this.tables.cliSession.id });
      return rows.length > 0;
    });
  }
}
