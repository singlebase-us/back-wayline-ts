import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ActorType } from "@wayline/common/identity";
import type { DeliveryRequest } from "../../module/delivery-request/domain/delivery-request";
import type { VersionPayload } from "../../module/delivery-request/domain/version-payload";
import { DeliveryRequestService } from "../../module/delivery-request/service/delivery-request-service";
import { WorkflowService } from "../../module/delivery-request/service/workflow-service";
import { servicePointErrors as errors } from "../../module/service-point/domain/error";
import { ServicePointService } from "../../module/service-point/service/service-point-service";
import { PostgresClient } from "./postgres-client";
import { PostgresHubTransaction } from "./postgres-hub-transaction";

const url = process.env.HUB_TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.includes("test"))
  throw new Error("HUB_TEST_DATABASE_URL must name a disposable test database");
const sql = new Client({ connectionString: url });
const transaction = new PostgresHubTransaction(new PostgresClient(url));
const workflow = new WorkflowService(transaction);
const requests = new DeliveryRequestService(transaction);
const servicePoints = new ServicePointService(transaction);
const user = { type: ActorType.HubUser, id: crypto.randomUUID() };
const outsider = { type: ActorType.HubUser, id: crypto.randomUUID() };
const admin = { type: ActorType.AdminUser, id: crypto.randomUUID() };
let organizationId: string;
let request: DeliveryRequest;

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
  await sql.query(
    "TRUNCATE hub.organizations, hub.audit_events, hub.service_point_accounts, hub.service_point_ledger_entries CASCADE",
  );
  organizationId = crypto.randomUUID();
  await sql.query(
    "INSERT INTO hub.organizations (id, owner_hub_user_id, name) VALUES ($1,$2,'Test')",
    [organizationId, user.id],
  );
  await sql.query(
    "INSERT INTO hub.organization_memberships (id,organization_id,hub_user_id,role) VALUES ($1,$2,$3,'owner')",
    [crypto.randomUUID(), organizationId, user.id],
  );
  request = await requests.createDeliveryRequest(
    user,
    organizationId,
    { title: "Initial", description: "" },
    "test",
  );
});

afterAll(async () => {
  await sql.end();
});

function payload(estimatedMinutes: number): VersionPayload {
  return {
    schema_version: "task-graph-version/v1",
    graph: {
      nodes: [
        {
          ref: "n_TASK001",
          type: "task",
          attributes: {
            title: "Implement",
            description: "Implement",
            estimated_minutes: estimatedMinutes,
            estimate_source: "manual",
          },
        },
        { ref: "n_SUMMARY", type: "summary", attributes: { title: "Done" } },
      ],
      edges: [{ ref: "e_DEP0001", source: "n_TASK001", target: "n_SUMMARY" }],
    },
  };
}

/** 通过 User 与 Admin 双确认把候选图发布为正式版本，与生产路径一致。 */
async function publish(estimatedMinutes: number): Promise<void> {
  const current = await requests.getDeliveryRequest(user, request.id);
  const lease = await workflow.acquireLease(admin, request.id);
  const version = await workflow.save(
    admin,
    request.id,
    {
      payload: payload(estimatedMinutes),
      lease_token: lease.leaseToken,
      expected_current_version_id: current.currentVersionId,
      is_autosaved: false,
    },
    "test",
  );
  await workflow.releaseLease(admin, request.id, lease.leaseToken);
  const change = await workflow.createChange(
    user,
    request.id,
    {
      candidate_version_id: version.id,
      expected_published_version_id: current.publishedVersionId,
    },
    "test",
  );
  const first = await workflow.command(
    user,
    request.id,
    change.id,
    { action: "confirm", candidate_version_id: version.id, expected_lock_version: 0 },
    "test",
  );
  await workflow.command(
    admin,
    request.id,
    change.id,
    {
      action: "confirm",
      candidate_version_id: version.id,
      expected_lock_version: first.lockVersion,
    },
    "test",
  );
}

async function grant(points: number, expectedLockVersion: number) {
  return servicePoints.createEntry(
    admin,
    organizationId,
    { kind: "grant", points, note: "Top up", expected_lock_version: expectedLockVersion },
    "test",
  );
}

function deduct(workMinutes: number, rateType: "workday" | "weekend", expectedLockVersion: number) {
  return servicePoints.deduct(
    admin,
    request.id,
    "n_TASK001",
    { work_minutes: workMinutes, rate_type: rateType, expected_lock_version: expectedLockVersion },
    "test",
  );
}

describe("service point PostgreSQL transactions", () => {
  it("grants lazily, deducts with the weekend multiplier and audits every write", async () => {
    await publish(300);
    expect((await servicePoints.getAccount(user, organizationId)).lockVersion).toBe(0);

    await grant(1_800, 0);
    const result = await deduct(60, "weekend", 1);

    expect(result.account).toMatchObject({ balancePoints: 1_710, lockVersion: 2 });
    expect(result.node).toMatchObject({ deductedMinutes: 60, remainingMinutes: 240 });
    const usage = await servicePoints.getUsage(user, request.id);
    expect(usage.nodes).toEqual([
      expect.objectContaining({ nodeRef: "n_TASK001", deductedMinutes: 60, deductedPoints: 90 }),
    ]);
    const audits = await sql.query(
      "SELECT action FROM hub.audit_events WHERE resource_type = 'service_point_ledger_entry' ORDER BY created_at",
    );
    expect(audits.rows.map((row: { action: string }) => row.action)).toEqual([
      "service_point.grant_created",
      "service_point.task_deducted",
    ]);
  });

  it("pages ledger entries and node deductions newest first", async () => {
    await publish(300);
    await grant(1_000, 0);
    await deduct(10, "workday", 1);
    await deduct(20, "workday", 2);
    await deduct(30, "weekend", 3);

    const first = await servicePoints.listDeductions(user, request.id, "n_TASK001", { limit: 2 });
    expect(first.items.map((row) => row.entry.workMinutes)).toEqual([30, 20]);
    const second = await servicePoints.listDeductions(user, request.id, "n_TASK001", {
      limit: 2,
      cursor: first.nextCursor!,
    });
    expect(second.items.map((row) => row.entry.workMinutes)).toEqual([10]);
    expect(second.nextCursor).toBeNull();

    const grants = await servicePoints.listEntries(user, organizationId, {
      limit: 20,
      kind: "grant",
    });
    expect(grants.items).toHaveLength(1);
  });

  it("lets only one of two concurrent deductions with the same lock version win", async () => {
    await publish(300);
    await grant(1_000, 0);

    const results = await Promise.allSettled([deduct(60, "workday", 1), deduct(60, "workday", 1)]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({
      reason: errors.conflict,
    });
    expect((await servicePoints.getAccount(admin, organizationId)).balancePoints).toBe(940);
  });

  it("keeps deductions when a new published version lowers X below the deducted total", async () => {
    await publish(120);
    await grant(1_000, 0);
    await deduct(100, "workday", 1);

    await publish(60);

    await expect(deduct(1, "workday", 2)).rejects.toMatchObject({
      code: 423007,
      details: { estimated_minutes: 60, deducted_minutes: 100, remaining_minutes: 0 },
    });
    const usage = await servicePoints.getUsage(user, request.id);
    expect(usage.nodes[0]).toMatchObject({
      estimatedMinutes: 60,
      deductedMinutes: 100,
      remainingMinutes: 0,
      deductible: false,
      notDeductibleReason: "quota_exhausted",
    });

    await publish(200);
    const result = await deduct(100, "workday", 2);
    expect(result.node).toMatchObject({ deductedMinutes: 200, remainingMinutes: 0 });
  });

  it("rejects insufficient balance and hides the organization from non-members", async () => {
    await publish(300);
    await grant(50, 0);

    await expect(deduct(60, "workday", 1)).rejects.toMatchObject({
      code: 423006,
      details: { required_points: 60, balance_points: 50 },
    });
    await expect(servicePoints.getAccount(outsider, organizationId)).rejects.toBe(errors.notFound);
    await expect(servicePoints.getUsage(outsider, request.id)).rejects.toBe(errors.notFound);
  });
});
