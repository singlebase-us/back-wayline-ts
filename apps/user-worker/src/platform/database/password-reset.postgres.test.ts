import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { mockPort } from "@wayline/testing";
import { generateKeyPair, exportPKCS8 } from "jose";
import { PostgresClient } from "./postgres-client";
import { PostgresUserRepository } from "../../module/user/infra/postgres-user-repository";
import { BcryptPasswordHasher } from "../../module/user/infra/bcrypt-password-hasher";
import { PasswordValidator } from "../../module/user/infra/password-validator";
import { RsaAuthTokenProvider } from "../../module/user/infra/rsa-auth-token-provider";
import { PasswordResetService } from "../../module/user/service/password-reset-service";
import { UserService } from "../../module/user/service/user-service";
import { hashPasswordResetToken } from "../../module/user/domain/password-reset";
import { userErrors } from "../../module/user/domain/error";
import { sessionWatermarkId } from "../../module/user/domain/session-watermark";
import type { PasswordResetEmailMessage } from "../../module/user/domain/password-reset-email";
import type { AuthTokenProvider } from "../../module/user/domain/auth-token-provider";

const url = process.env.USER_TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.includes("test"))
  throw new Error("USER_TEST_DATABASE_URL must name a disposable test database");
const database = new PostgresClient(url);
const sql = new Client({ connectionString: url });
const repository = new PostgresUserRepository(database);
const hasher = new BcryptPasswordHasher(4);
const validator = new PasswordValidator();
const userId = crypto.randomUUID();
const email = "alice@example.com";
const deliveries: PasswordResetEmailMessage[] = [];
const service = new PasswordResetService(repository, hasher, validator, {
  deliver: async (message) => {
    deliveries.push(message);
    return "sent";
  },
});
let ownsSchema = false;

beforeAll(async () => {
  await sql.connect();
  const existing = await sql.query("select 1 from pg_namespace where nspname = 'user'");
  if (existing.rowCount) throw new Error("Use a fresh empty test database");
  ownsSchema = true;
  const folder = resolve("migrations/user");
  for (const file of (await readdir(folder)).filter((name) => name.endsWith(".up.sql")).sort()) {
    await sql.query(await readFile(resolve(folder, file), "utf8"));
  }
});

beforeEach(async () => {
  deliveries.length = 0;
  await sql.query(
    'TRUNCATE "user".hub_user, "user".admin_user, "user".refresh_token_revocation CASCADE',
  );
  await sql.query(
    'INSERT INTO "user".hub_user (id, username, email, password_hash) VALUES ($1, $2, $3, $4)',
    [userId, "Alice", email, await hasher.hash("old-password")],
  );
});

afterAll(async () => {
  if (ownsSchema) await sql.query('DROP SCHEMA "user" CASCADE');
  await sql.end();
});

describe("password reset PostgreSQL contract", () => {
  it("persists only the digest, expiry and delivery result", async () => {
    await service.forgot({ email });
    const token = deliveries[0]!.token;
    const result = await sql.query(
      'SELECT *, extract(epoch from expires_at - created_at)::integer AS ttl FROM "user".password_reset_tokens',
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      token_hash: await hashPasswordResetToken(token),
      status: "pending",
      delivery_status: "sent",
      delivery_attempts: 1,
      ttl: 1800,
    });
    expect(JSON.stringify(result.rows)).not.toContain(token);
  });

  it("serializes simultaneous forgot requests inside the cooldown", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => service.forgot({ email })),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    for (const result of results)
      if (result.status === "rejected") expect(result.reason).toBe(userErrors.passwordResetTooSoon);
    expect(deliveries).toHaveLength(1);
    expect(
      (await sql.query('SELECT count(*)::integer AS count FROM "user".password_reset_tokens'))
        .rows[0],
    ).toEqual({ count: 1 });
  });

  it("never exceeds five requests per day even when prechecks race", async () => {
    await sql.query(
      `INSERT INTO "user".password_reset_tokens (id, hub_user_id, token_hash, created_at, expires_at)
      SELECT gen_random_uuid(), $1, lpad(i::text, 64, '0'), clock_timestamp() - interval '2 minutes', clock_timestamp() + interval '20 minutes' FROM generate_series(1, 4) AS i`,
      [userId],
    );
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => service.forgot({ email })),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const counts = await sql.query(
      `SELECT count(*)::integer AS count, count(*) FILTER (WHERE status='pending')::integer AS pending FROM "user".password_reset_tokens`,
    );
    expect(counts.rows[0]).toEqual({ count: 5, pending: 1 });
    await sql.query(
      `UPDATE "user".password_reset_tokens SET created_at = clock_timestamp() - interval '2 minutes'`,
    );
    await expect(service.forgot({ email })).rejects.toBe(userErrors.passwordResetTooSoon);
  });

  it("invalidates the previous link after a new request", async () => {
    await service.forgot({ email });
    const old = deliveries[0]!.token;
    await sql.query(
      `UPDATE "user".password_reset_tokens SET created_at = clock_timestamp() - interval '61 seconds'`,
    );
    await service.forgot({ email });
    await expect(service.reset({ token: old, password: "new-password" })).rejects.toBe(
      userErrors.invalidResetToken,
    );
    await expect(
      service.reset({ token: deliveries[1]!.token.toUpperCase(), password: "new-password" }),
    ).resolves.toEqual({ reset: true });
  });

  it("allows exactly one concurrent reset and revokes existing sessions", async () => {
    await createCliSession();
    await service.forgot({ email });
    const token = deliveries[0]!.token;
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => service.reset({ token, password: "new-password" })),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    for (const result of results)
      if (result.status === "rejected") expect(result.reason).toBe(userErrors.invalidResetToken);
    const user = await repository.findHubUserById(userId);
    expect(await hasher.compare(user!.passwordHash!, "new-password")).toBe(true);
    expect(await hasher.compare(user!.passwordHash!, "old-password")).toBe(false);
    expect(
      (await sql.query('SELECT status, revoke_reason FROM "user".cli_session')).rows[0],
    ).toEqual({ status: "revoked", revoke_reason: "password_reset" });
    const at = await repository.findSessionRevokedAt(ActorType.HubUser, userId);
    expect(at).toBeInstanceOf(Date);
    const users = new UserService(
      repository,
      hasher,
      validator,
      mockPort<AuthTokenProvider>({
        verifyRefresh: async () => ({
          subject: userId,
          actorType: ActorType.HubUser,
          tokenId: crypto.randomUUID(),
          issuedAt: new Date(at!.getTime() - 1000),
          expiresAt: new Date(Date.now() + 3600000),
        }),
      }),
    );
    await expect(users.refreshHubUserToken({ refreshToken: "old-refresh" })).rejects.toBe(
      userErrors.invalidRefreshToken,
    );
    await expect(service.reset({ token, password: "another-password" })).rejects.toBe(
      userErrors.invalidResetToken,
    );
  });

  it("rolls back consumption, password and watermark if session revocation fails", async () => {
    await createCliSession();
    await service.forgot({ email });
    const token = deliveries[0]!.token;
    await sql.query(
      `CREATE FUNCTION "user".reject_reset_revoke() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test rollback'; END $$`,
    );
    await sql.query(
      `CREATE TRIGGER reject_reset_revoke BEFORE UPDATE ON "user".cli_session FOR EACH ROW EXECUTE FUNCTION "user".reject_reset_revoke()`,
    );
    try {
      await expect(service.reset({ token, password: "new-password" })).rejects.toThrow();
      const user = await repository.findHubUserById(userId);
      expect(await hasher.compare(user!.passwordHash!, "old-password")).toBe(true);
      expect(
        await repository.findUsablePasswordReset(await hashPasswordResetToken(token), new Date()),
      ).not.toBeNull();
      expect(await repository.findSessionRevokedAt(ActorType.HubUser, userId)).toBeNull();
      expect((await sql.query('SELECT status FROM "user".cli_session')).rows[0]).toEqual({
        status: "active",
      });
    } finally {
      await sql.query('DROP TRIGGER reject_reset_revoke ON "user".cli_session');
      await sql.query('DROP FUNCTION "user".reject_reset_revoke()');
    }
    await expect(service.reset({ token, password: "new-password" })).resolves.toEqual({
      reset: true,
    });
  });

  it.each(["expired", "disabled", "deleted", "oauth", "email-changed"])(
    "rejects %s links without changing credentials",
    async (reason) => {
      await service.forgot({ email });
      if (reason === "expired")
        await sql.query(
          `UPDATE "user".password_reset_tokens SET expires_at = clock_timestamp() - interval '1 second'`,
        );
      if (reason === "disabled") await sql.query(`UPDATE "user".hub_user SET status='disabled'`);
      if (reason === "deleted") await sql.query(`UPDATE "user".hub_user SET is_deleted=true`);
      if (reason === "oauth") await sql.query(`UPDATE "user".hub_user SET password_hash=null`);
      if (reason === "email-changed")
        await repository.updateHubUser(userId, { email: "new@example.com" }, new Date());
      await expect(
        service.reset({ token: deliveries[0]!.token, password: "new-password" }),
      ).rejects.toBe(userErrors.invalidResetToken);
      expect(await repository.findSessionRevokedAt(ActorType.HubUser, userId)).toBeNull();
    },
  );

  it("updates the watermark on repeated resets and allows fresh logins", async () => {
    const { privateKey } = await generateKeyPair("RS256", {
      modulusLength: 2048,
      extractable: true,
    });
    const tokens = new RsaAuthTokenProvider({
      privateKeyPem: await exportPKCS8(privateKey),
      kid: "test",
      issuer: "test",
      accessAudience: "access",
      refreshAudience: "refresh",
      accessTtlSeconds: 900,
      hubRefreshTtlSeconds: 2592000,
      adminRefreshTtlSeconds: 604800,
      cliAccessTtlSeconds: 600,
    });
    const users = new UserService(repository, hasher, validator, tokens);
    const old = await users.loginHubUser({ email, password: "old-password" }, "");
    await service.forgot({ email });
    await service.reset({ token: deliveries[0]!.token, password: "first-password" });
    const first = await repository.findSessionRevokedAt(ActorType.HubUser, userId);
    await expect(users.refreshHubUserToken({ refreshToken: old.refreshToken })).rejects.toBe(
      userErrors.invalidRefreshToken,
    );
    const fresh = await users.loginHubUser({ email, password: "first-password" }, "");
    await expect(
      users.refreshHubUserToken({ refreshToken: fresh.refreshToken }),
    ).resolves.toHaveProperty("accessToken");
    await sql.query(
      `UPDATE "user".password_reset_tokens SET created_at = clock_timestamp() - interval '61 seconds'`,
    );
    await service.forgot({ email });
    await service.reset({ token: deliveries[1]!.token, password: "second-password" });
    await expect(users.refreshHubUserToken({ refreshToken: fresh.refreshToken })).rejects.toBe(
      userErrors.invalidRefreshToken,
    );
    expect(
      (await repository.findSessionRevokedAt(ActorType.HubUser, userId))!.getTime(),
    ).toBeGreaterThanOrEqual(first!.getTime());
    expect(
      (
        await sql.query(
          'SELECT count(*)::integer AS count FROM "user".refresh_token_revocation WHERE token_id=$1',
          [sessionWatermarkId(ActorType.HubUser, userId)],
        )
      ).rows[0],
    ).toEqual({ count: 1 });
    const latest = await users.loginHubUser({ email, password: "second-password" }, "");
    await expect(
      users.refreshHubUserToken({ refreshToken: latest.refreshToken }),
    ).resolves.toHaveProperty("accessToken");
  });
});

async function createCliSession() {
  await sql.query(
    `INSERT INTO "user".cli_session (id, hub_user_id, client_id, display_name, refresh_token_hash, status, absolute_expires_at, idle_expires_at, last_used_at)
    VALUES ($1, $2, 'wayline-cli', 'test', $3, 'active', clock_timestamp() + interval '30 days', clock_timestamp() + interval '7 days', clock_timestamp())`,
    [crypto.randomUUID(), userId, "a".repeat(64)],
  );
}
