import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ActorType } from "@wayline/common/identity";
import type { InvitationEmailMessage } from "../../module/organization/domain/email-delivery";
import { organizationErrors } from "../../module/organization/domain/error";
import {
  hashInvitationToken,
  invitationActorQuotaLimit,
  invitationOrganizationQuotaLimit,
  invitationResendCooldownSeconds,
  invitationTtlSeconds,
} from "../../module/organization/domain/invitation";
import { InvitationService } from "../../module/organization/service/invitation-service";
import { OrganizationService } from "../../module/organization/service/organization-service";
import { PostgresClient } from "./postgres-client";
import { PostgresHubTransaction } from "./postgres-hub-transaction";

const url = process.env.HUB_TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.includes("test"))
  throw new Error("HUB_TEST_DATABASE_URL must name a disposable test database");
const sql = new Client({ connectionString: url });
const transaction = new PostgresHubTransaction(new PostgresClient(url));

const baseClock = new Date("2026-10-23T08:00:00.000Z");
let clock = baseClock;
const deliveries: InvitationEmailMessage[] = [];
const invitations = new InvitationService(
  transaction,
  () => clock,
  undefined,
  {
    deliver: async (message) => {
      deliveries.push(message);
      return "sent";
    },
  },
  {
    getEmail: async (id) => `${id}@corp.com`,
    lookup: async () => new Map(),
  },
);
const organizations = new OrganizationService(transaction, () => clock);

const owner = { type: ActorType.HubUser, id: crypto.randomUUID() } as const;
const collaborator = { type: ActorType.HubUser, id: crypto.randomUUID() } as const;
const joiner = { type: ActorType.HubUser, id: crypto.randomUUID() } as const;
let organizationId: string;

beforeAll(async () => {
  await sql.connect();
  // Do not erase a pre-existing schema, even in a test database.
  const existing = await sql.query("select 1 from pg_namespace where nspname = 'hub'");
  if (existing.rowCount) throw new Error("Use a fresh empty test database");
  const directory = resolve("migrations/hub");
  for (const file of (await readdir(directory)).filter((name) => name.endsWith(".up.sql")).sort())
    await sql.query(await readFile(resolve(directory, file), "utf8"));
});

beforeEach(async () => {
  clock = baseClock;
  deliveries.length = 0;
  await sql.query(
    "TRUNCATE hub.organizations, hub.organization_invitations, hub.developer_profiles, hub.audit_events CASCADE",
  );
  organizationId = crypto.randomUUID();
  await sql.query(
    "INSERT INTO hub.organizations (id, owner_hub_user_id, name) VALUES ($1,$2,'Test')",
    [organizationId, owner.id],
  );
  await insertMembership(owner.id, "owner");
  await insertMembership(collaborator.id, "collaborator");
});

afterAll(async () => {
  await sql.end();
});

describe("hub invitation postgres", () => {
  it("persists the hashed token, marks delivery and audits the creation", async () => {
    const { invitation: created, inviteToken } = await invitations.create(
      owner,
      organizationId,
      { email: " Alex@Corp.com " },
      "request-1",
    );

    expect(created).toMatchObject({
      organizationId,
      email: "alex@corp.com",
      role: "collaborator",
      status: "pending",
      invitedBy: owner.id,
      deliveryStatus: "sent",
      deliveryAttempts: 1,
    });
    expect(created.expiresAt.getTime()).toBe(clock.getTime() + invitationTtlSeconds * 1000);

    const stored = await sql.query(
      `SELECT token_hash, token_hash ~ '^[0-9a-f]{64}$' AS hashed, email,
              sent_at IS NOT NULL AS delivered,
              first_opened_at IS NULL AS unopened
       FROM hub.organization_invitations WHERE id = $1`,
      [created.id],
    );
    expect(stored.rows[0]).toMatchObject({
      token_hash: await hashInvitationToken(tokenFor("alex@corp.com")),
      hashed: true,
      email: "alex@corp.com",
      delivered: true,
      unopened: true,
    });

    const wholeRow = await sql.query("SELECT * FROM hub.organization_invitations WHERE id = $1", [
      created.id,
    ]);
    expect(JSON.stringify(wholeRow.rows[0])).not.toContain(inviteToken);

    const audited = await sql.query(
      "SELECT action, resource_type, actor_id FROM hub.audit_events WHERE resource_id = $1",
      [created.id],
    );
    expect(audited.rows).toEqual([
      {
        action: "organization_invitation.created",
        resource_type: "organization_invitation",
        actor_id: owner.id,
      },
    ]);
  });

  it("rejects a second pending invitation for the same mailbox regardless of case", async () => {
    await invitations.create(owner, organizationId, { email: "alex@corp.com" }, "request-1");

    await expect(
      invitations.create(collaborator, organizationId, { email: "ALEX@CORP.COM" }, "request-2"),
    ).rejects.toBe(organizationErrors.stateConflict);
    await expect(
      invitations.create(owner, organizationId, { email: "not-an-email" }, "request-3"),
    ).rejects.toBe(organizationErrors.invalidEmail);

    const counted = await sql.query<{ total: number }>(
      "SELECT count(*)::int AS total FROM hub.organization_invitations",
    );
    expect(counted.rows[0]?.total).toBe(1);
  });

  it("enforces the per-actor and per-organization quota", async () => {
    for (let index = 0; index < invitationActorQuotaLimit; index += 1) {
      await invitations.create(
        collaborator,
        organizationId,
        { email: `invitee${index}@corp.com` },
        `request-${index}`,
      );
    }
    await expect(
      invitations.create(collaborator, organizationId, { email: "extra@corp.com" }, "request-x"),
    ).rejects.toBe(organizationErrors.invitationQuotaExceeded);

    const inviters = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    for (const hubUserId of inviters) await insertMembership(hubUserId, "collaborator");
    for (
      let index = 0;
      index < invitationOrganizationQuotaLimit - invitationActorQuotaLimit;
      index += 1
    ) {
      await invitations.create(
        { type: ActorType.HubUser, id: inviters[index % inviters.length] ?? owner.id },
        organizationId,
        { email: `org${index}@corp.com` },
        `org-${index}`,
      );
    }
    await expect(
      invitations.create(owner, organizationId, { email: "late@corp.com" }, "request-y"),
    ).rejects.toBe(organizationErrors.invitationQuotaExceeded);
  });

  it("previews without consuming the invitation and records the first open", async () => {
    const { invitation: created } = await invitations.create(
      owner,
      organizationId,
      { email: "alex@corp.com" },
      "request-1",
    );
    const token = tokenFor("alex@corp.com");

    await expect(invitations.preview(token)).resolves.toEqual({
      organizationName: "Test",
      status: "pending",
      expiresAt: created.expiresAt,
    });
    await expect(invitations.preview(token)).resolves.toMatchObject({ status: "pending" });

    const stored = await sql.query(
      "SELECT status, first_opened_at IS NOT NULL AS opened FROM hub.organization_invitations WHERE id = $1",
      [created.id],
    );
    expect(stored.rows[0]).toEqual({ status: "pending", opened: true });
    await expect(invitations.preview("0".repeat(64))).rejects.toBe(organizationErrors.notFound);
  });

  it("accepts a live invitation into a collaborator membership and blocks reuse", async () => {
    const { invitation: created } = await invitations.create(
      owner,
      organizationId,
      { email: "alex@corp.com" },
      "request-1",
    );

    const accepted = await invitations.accept(joiner, tokenFor("alex@corp.com"), "request-2");
    expect(accepted).toMatchObject({
      organizationId,
      organizationName: "Test",
      membership: { hubUserId: joiner.id, role: "collaborator" },
    });

    const stored = await sql.query(
      "SELECT status, accepted_by, email IS NULL AS cleared FROM hub.organization_invitations WHERE id = $1",
      [created.id],
    );
    expect(stored.rows[0]).toEqual({ status: "accepted", accepted_by: joiner.id, cleared: true });

    await expect(
      invitations.accept(
        { type: ActorType.HubUser, id: crypto.randomUUID() },
        tokenFor("alex@corp.com"),
        "request-3",
      ),
    ).rejects.toBe(organizationErrors.invitationNotAcceptable);

    const members = await organizations.listMembers(owner, organizationId, { limit: 20 });
    expect(
      members.items
        .map((member) => `${member.membership.hubUserId}:${member.membership.role}`)
        .sort(),
    ).toEqual(
      [`${collaborator.id}:collaborator`, `${joiner.id}:collaborator`, `${owner.id}:owner`].sort(),
    );
  });

  it("refuses to add an existing member and revokes that invitation", async () => {
    const { invitation: created } = await invitations.create(
      owner,
      organizationId,
      { email: "alex@corp.com" },
      "request-1",
    );

    await expect(
      invitations.accept(collaborator, tokenFor("alex@corp.com"), "request-2"),
    ).rejects.toBe(organizationErrors.invitationAlreadyMember);
    const stored = await sql.query(
      "SELECT status FROM hub.organization_invitations WHERE id = $1",
      [created.id],
    );
    expect(stored.rows[0]).toEqual({ status: "revoked" });
  });

  it("settles expiry lazily on read paths and refuses an expired token", async () => {
    const { invitation: created } = await invitations.create(
      owner,
      organizationId,
      { email: "alex@corp.com" },
      "request-1",
    );
    clock = new Date(clock.getTime() + (invitationTtlSeconds + 60) * 1000);

    await expect(invitations.preview(tokenFor("alex@corp.com"))).resolves.toMatchObject({
      status: "expired",
    });
    await expect(invitations.accept(joiner, tokenFor("alex@corp.com"), "request-2")).rejects.toBe(
      organizationErrors.invitationNotAcceptable,
    );
    await expect(invitations.list(owner, organizationId, { limit: 20 })).resolves.toMatchObject({
      items: [{ invitation: { id: created.id, status: "expired" } }],
    });

    const stored = await sql.query(
      "SELECT status FROM hub.organization_invitations WHERE id = $1",
      [created.id],
    );
    expect(stored.rows[0]).toEqual({ status: "expired" });
  });

  it("resends by revoking the previous row and honouring the cooldown", async () => {
    const { invitation: first } = await invitations.create(
      collaborator,
      organizationId,
      { email: "alex@corp.com" },
      "request-1",
    );

    await expect(
      invitations.resend(collaborator, organizationId, first.id, "request-2"),
    ).rejects.toBe(organizationErrors.invitationResendTooSoon);
    await expect(invitations.resend(joiner, organizationId, first.id, "request-3")).rejects.toBe(
      organizationErrors.notFound,
    );

    clock = new Date(clock.getTime() + (invitationResendCooldownSeconds + 1) * 1000);
    // 邀请只属于发起人：Owner 也重发不了 Collaborator 发出的邀请。
    await expect(invitations.resend(owner, organizationId, first.id, "request-4")).rejects.toBe(
      organizationErrors.notFound,
    );
    const { invitation: replacement, inviteToken } = await invitations.resend(
      collaborator,
      organizationId,
      first.id,
      "request-5",
    );

    expect(replacement).toMatchObject({ status: "pending", invitedBy: collaborator.id });
    expect(replacement.id).not.toBe(first.id);
    expect(replacement.tokenHash).toBe(await hashInvitationToken(inviteToken));
    expect(inviteToken).toBe(tokenFor("alex@corp.com"));
    const stored = await sql.query<{ status: string }>(
      "SELECT status FROM hub.organization_invitations WHERE id = ANY($1)",
      [[first.id, replacement.id]],
    );
    expect(stored.rows.map((row) => row.status).sort()).toEqual(["pending", "revoked"]);
    expect(deliveries).toHaveLength(2);
  });

  it("revokes once and rejects a second revoke", async () => {
    const { invitation: created } = await invitations.create(
      owner,
      organizationId,
      { email: "alex@corp.com" },
      "request-1",
    );

    await expect(
      invitations.revoke(collaborator, organizationId, created.id, "request-2"),
    ).rejects.toBe(organizationErrors.notFound);
    await expect(
      invitations.revoke(owner, organizationId, created.id, "request-3"),
    ).resolves.toEqual({ id: created.id, status: "revoked" });
    await expect(invitations.revoke(owner, organizationId, created.id, "request-4")).rejects.toBe(
      organizationErrors.stateConflict,
    );
    await expect(
      invitations.revoke(owner, organizationId, crypto.randomUUID(), "request-5"),
    ).rejects.toBe(organizationErrors.notFound);
  });

  it("pages invitations and members through opaque cursors", async () => {
    for (const offset of [1, 2, 3]) {
      clock = new Date(baseClock.getTime() + offset * 60_000);
      await invitations.create(
        owner,
        organizationId,
        { email: `invitee${offset}@corp.com` },
        `page-${offset}`,
      );
    }
    clock = baseClock;

    const firstPage = await invitations.list(owner, organizationId, { limit: 2 });
    expect(firstPage.items.map((item) => item.invitation.email)).toEqual([
      "invitee3@corp.com",
      "invitee2@corp.com",
    ]);
    expect(firstPage.nextCursor).not.toBeNull();
    const secondPage = await invitations.list(owner, organizationId, {
      limit: 2,
      cursor: firstPage.nextCursor ?? undefined,
    });
    expect(secondPage.items.map((item) => item.invitation.email)).toEqual(["invitee1@corp.com"]);
    expect(secondPage.nextCursor).toBeNull();
    await expect(
      invitations.list(owner, organizationId, { limit: 20, status: "revoked" }),
    ).resolves.toMatchObject({ items: [] });

    const extraMembers = [crypto.randomUUID(), crypto.randomUUID()];
    for (const hubUserId of extraMembers) await insertMembership(hubUserId, "collaborator");

    const memberPage = await organizations.listMembers(owner, organizationId, { limit: 3 });
    expect(memberPage.items).toHaveLength(3);
    expect(memberPage.nextCursor).not.toBeNull();
    const memberTail = await organizations.listMembers(owner, organizationId, {
      limit: 3,
      cursor: memberPage.nextCursor ?? undefined,
    });
    const everyMember = [...memberPage.items, ...memberTail.items];
    expect(everyMember).toHaveLength(4);
    expect(new Set(everyMember.map((member) => member.membership.id)).size).toBe(4);
    await expect(
      organizations.listMembers(owner, organizationId, { limit: 20, role: "collaborator" }),
    ).resolves.toMatchObject({
      items: [
        { membership: { role: "collaborator" } },
        { membership: { role: "collaborator" } },
        { membership: { role: "collaborator" } },
      ],
    });
    await expect(
      organizations.listMembers({ type: ActorType.HubUser, id: joiner.id }, organizationId, {
        limit: 20,
      }),
    ).rejects.toBe(organizationErrors.notFound);
  });
});

async function insertMembership(hubUserId: string, role: "owner" | "collaborator"): Promise<void> {
  await sql.query(
    "INSERT INTO hub.organization_memberships (id, organization_id, hub_user_id, role) VALUES ($1,$2,$3,$4)",
    [crypto.randomUUID(), organizationId, hubUserId, role],
  );
}

/** 明文邀请码只存在于发信回调里，测试通过收件地址把它取回来。 */
function tokenFor(recipientEmail: string): string {
  const token = deliveries
    .filter((message) => message.recipientEmail === recipientEmail)
    .at(-1)?.token;
  if (!token) throw new Error(`no invitation delivered to ${recipientEmail}`);
  return token;
}
