import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "pg";
import { beforeAll, beforeEach, afterAll, describe, it, expect } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { DeliveryRequestService } from "../../module/delivery-request/service/delivery-request-service";
import { DeliveryRequestContextQuery } from "../../module/delivery-request/service/delivery-request-context-query";
import { WorkflowService } from "../../module/delivery-request/service/workflow-service";
import { TaskGraphService } from "../../module/task-graph/service/task-graph-service";
import { TaskExecutionService } from "../../module/task-execution/service/task-execution-service";
import { TaskDiscussionService } from "../../module/task-discussion/service/task-discussion-service";
import type { DeliveryRequest } from "../../module/delivery-request/domain/delivery-request";
import type { VersionPayload } from "../../module/delivery-request/domain/version-payload";
import type { WorkflowActor } from "../../module/delivery-request/domain/workflow";
import { deliveryRequestErrors as errors } from "../../module/delivery-request/domain/error";
import { PostgresClient } from "./postgres-client";
import { PostgresHubTransaction } from "./postgres-hub-transaction";

const url = process.env.HUB_TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.includes("test"))
  throw new Error("HUB_TEST_DATABASE_URL must name a disposable test database");
const sql = new Client({ connectionString: url });
const transaction = new PostgresHubTransaction(new PostgresClient(url));
const workflow = new WorkflowService(transaction);
const requests = new DeliveryRequestService(transaction);
const graphs = new TaskGraphService(transaction);
const executions = new TaskExecutionService(transaction);
const contexts = new DeliveryRequestContextQuery(transaction);
const user = { type: ActorType.HubUser, id: crypto.randomUUID() };
const admin = { type: ActorType.AdminUser, id: crypto.randomUUID() };
const agent: WorkflowActor = { type: "agent", id: crypto.randomUUID() };
let request: DeliveryRequest;
let organizationId: string;
beforeAll(async () => {
  await sql.connect();
  // Do not erase a pre-existing schema, even in a test database.
  const existing = await sql.query("select 1 from pg_namespace where nspname = 'hub'");
  if (existing.rowCount) throw new Error("Use a fresh empty test database");
  const directory = resolve("migrations/hub");
  for (const file of (await readdir(directory)).filter((file) => file.endsWith(".up.sql")).sort())
    await sql.query(await readFile(resolve(directory, file), "utf8"));
});
beforeEach(async () => {
  await sql.query("TRUNCATE hub.organizations, hub.developer_profiles, hub.audit_events CASCADE");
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
function payload(title = "Candidate"): VersionPayload {
  return {
    schema_version: "task-graph-version/v1",
    graph: {
      nodes: [
        {
          ref: "n_TASK001",
          type: "task",
          attributes: {
            title,
            description: "Implement",
            estimated_minutes: 60,
            estimate_source: "manual",
          },
        },
        { ref: "n_SUMMARY", type: "summary", attributes: { title: "Done" } },
      ],
      edges: [{ ref: "e_DEP0001", source: "n_TASK001", target: "n_SUMMARY" }],
    },
  };
}
async function candidate(value = payload()) {
  const lease = await workflow.acquireLease(admin, request.id);
  const version = await workflow.save(
    admin,
    request.id,
    {
      payload: value,
      lease_token: lease.leaseToken,
      expected_current_version_id: request.currentVersionId,
      is_autosaved: false,
    },
    "test",
  );
  return { lease, version };
}
async function review(versionId: string) {
  return workflow.createChange(
    user,
    request.id,
    { candidate_version_id: versionId, expected_published_version_id: request.publishedVersionId },
    "test",
  );
}
async function publish(versionId: string) {
  const change = await review(versionId);
  const first = await workflow.command(
    user,
    request.id,
    change.id,
    { action: "confirm", candidate_version_id: versionId, expected_lock_version: 0 },
    "test",
  );
  return workflow.command(
    admin,
    request.id,
    change.id,
    {
      action: "confirm",
      candidate_version_id: versionId,
      expected_lock_version: first.lockVersion,
    },
    "test",
  );
}
async function createDeveloperProfile(): Promise<string> {
  const developerProfileId = crypto.randomUUID();
  await sql.query("INSERT INTO hub.developer_profiles(id,name) VALUES ($1,'Developer')", [
    developerProfileId,
  ]);
  return developerProfileId;
}
describe("n8n-like workflow PostgreSQL transactions", () => {
  it("projects only the current open Change into Delivery Request list items", async () => {
    const list = async () =>
      (await requests.listDeliveryRequests(user, { limit: 20 }, organizationId)).items[0]!;

    expect((await list()).openChange).toBeNull();

    const { version } = await candidate();
    let change = await review(version.id);
    expect((await list()).openChange).toMatchObject({
      id: change.id,
      status: "waiting_review",
      userConfirmed: false,
      adminConfirmed: false,
    });

    change = await workflow.command(
      user,
      request.id,
      change.id,
      {
        action: "confirm",
        candidate_version_id: version.id,
        expected_lock_version: change.lockVersion,
      },
      "test",
    );
    expect((await list()).openChange).toMatchObject({
      status: "waiting_review",
      userConfirmed: true,
      adminConfirmed: false,
    });

    change = await workflow.command(
      admin,
      request.id,
      change.id,
      {
        action: "request_changes",
        feedback: "Please revise",
        expected_lock_version: change.lockVersion,
      },
      "test",
    );
    expect((await list()).openChange).toMatchObject({
      status: "changes_requested",
      userConfirmed: false,
      adminConfirmed: false,
    });

    await workflow.command(
      user,
      request.id,
      change.id,
      { action: "withdraw", expected_lock_version: change.lockVersion },
      "test",
    );
    expect((await list()).openChange).toBeNull();
  });

  it("filters admin Delivery Request lists by open Change status", async () => {
    const ids = async (changeStatus?: "open" | "waiting_review" | "changes_requested") =>
      (
        await requests.listDeliveryRequests(admin, {
          limit: 20,
          organization_id: organizationId,
          ...(changeStatus ? { change_status: changeStatus } : {}),
        })
      ).items.map((item) => item.request.id);

    expect(await ids()).toEqual([request.id]);
    expect(await ids("open")).toEqual([]);

    const { version } = await candidate();
    const change = await review(version.id);
    expect(await ids("open")).toEqual([request.id]);
    expect(await ids("waiting_review")).toEqual([request.id]);
    expect(await ids("changes_requested")).toEqual([]);

    await workflow.command(
      admin,
      request.id,
      change.id,
      {
        action: "request_changes",
        feedback: "Please revise",
        expected_lock_version: change.lockVersion,
      },
      "test",
    );
    expect(await ids("open")).toEqual([request.id]);
    expect(await ids("waiting_review")).toEqual([]);
    expect(await ids("changes_requested")).toEqual([request.id]);
  });

  it("lets an organization member update display content without creating a graph version", async () => {
    const { version } = await candidate();
    const before = await requests.getDeliveryRequest(user, request.id);
    const updated = await requests.updateContent(
      user,
      request.id,
      {
        title: "Renamed request",
        description: "Display text changed independently",
        expected_lock_version: before.lockVersion,
      },
      "test",
    );
    expect(updated.currentVersionId).toBe(version.id);
    expect(updated.publishedVersionId).toBe(request.publishedVersionId);
    await expect(
      requests.updateContent(
        admin,
        request.id,
        { title: "Stale", expected_lock_version: before.lockVersion },
        "test",
      ),
    ).rejects.toMatchObject({ status: 409 });

    await publish(version.id);
    const published = await requests.getDeliveryRequest(user, request.id);
    expect(published).toMatchObject({
      title: "Renamed request",
      description: "Display text changed independently",
      publishedVersionId: version.id,
    });
    expect(
      await workflow.diff(user, request.id, request.publishedVersionId, version.id),
    ).not.toHaveProperty("request");
  });

  it("submits an offline version without a lease and rejects a stale retry", async () => {
    const submitted = await workflow.submitVersion(
      user,
      request.id,
      {
        expected_current_version_id: request.currentVersionId,
        source: { type: "payload", payload: payload("Offline estimate") },
        name: "Offline estimate",
      },
      "test",
    );

    expect(submitted).toMatchObject({
      deliveryRequestId: request.id,
      name: "Offline estimate",
      isAutosaved: false,
      sourceAgentAnalysisId: null,
      createdByType: "user",
      createdById: user.id,
    });
    expect((await requests.getDeliveryRequest(user, request.id)).currentVersionId).toBe(
      submitted.id,
    );

    await expect(
      workflow.submitVersion(
        user,
        request.id,
        {
          expected_current_version_id: request.currentVersionId,
          source: { type: "payload", payload: payload("Offline estimate") },
        },
        "retry",
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      workflow.submitVersion(
        { type: ActorType.HubUser, id: crypto.randomUUID() },
        request.id,
        {
          expected_current_version_id: submitted.id,
          source: { type: "payload", payload: payload("Not a member") },
        },
        "test",
      ),
    ).rejects.toMatchObject({ status: 404 });

    const count = await sql.query(
      "SELECT count(*)::int AS count FROM hub.delivery_request_versions WHERE delivery_request_id = $1",
      [request.id],
    );
    expect(count.rows[0]).toEqual({ count: 2 });
  });

  it("allows administrators to switch between every delivery status", async () => {
    const developing = await requests.updateStatus(
      admin,
      request.id,
      { status: "developing", expected_lock_version: 0 },
      "test",
    );
    expect(developing.status).toBe("developing");
    const completed = await requests.updateStatus(
      admin,
      request.id,
      { status: "completed", expected_lock_version: developing.lockVersion },
      "test",
    );
    expect(completed.status).toBe("completed");
    const planning = await requests.updateStatus(
      admin,
      request.id,
      { status: "planning", expected_lock_version: completed.lockVersion },
      "test",
    );
    expect(planning.status).toBe("planning");
  });
  it("does not reopen a completed request when publishing a structural version", async () => {
    const { version } = await candidate();
    const current = await requests.getDeliveryRequest(user, request.id);
    await requests.updateStatus(
      admin,
      request.id,
      { status: "completed", expected_lock_version: current.lockVersion },
      "test",
    );
    await publish(version.id);
    expect((await requests.getDeliveryRequest(user, request.id)).status).toBe("completed");
  });
  it("restores deleted nodes with their original IDs, execution state and comments", async () => {
    const { version, lease } = await candidate();
    await publish(version.id);
    const developerProfileId = await createDeveloperProfile();
    await executions.update(
      admin,
      request.id,
      "n_TASK001",
      { expected_lock_version: 0, status: "implementing" },
      "test",
    );
    await new TaskDiscussionService(transaction).createComment(
      admin,
      request.id,
      "n_TASK001",
      { developer_profile_id: developerProfileId, content: "Retained" },
      "test",
    );
    const original = (
      await sql.query("SELECT id FROM hub.task_node_identities WHERE node_ref='n_TASK001'")
    ).rows[0] as { id: string };
    const reduced = payload();
    reduced.graph.nodes = reduced.graph.nodes.filter((node) => node.type === "summary");
    reduced.graph.edges = [];
    const removed = await workflow.save(
      admin,
      request.id,
      {
        payload: reduced,
        lease_token: lease.leaseToken,
        expected_current_version_id: version.id,
        is_autosaved: false,
      },
      "test",
    );
    request = await requests.getDeliveryRequest(user, request.id);
    await publish(removed.id);
    expect((await graphs.getGraph(user, request.id)).nodes).toHaveLength(1);
    expect(
      (await executions.get(user, request.id)).nodes.find((node) => node.node_ref === "n_TASK001"),
    ).toBeUndefined();
    expect(
      (await executions.get(user, request.id, version.id)).nodes.find(
        (node) => node.node_ref === "n_TASK001",
      ),
    ).toMatchObject({ status: "implementing" });
    const restored = await workflow.restore(
      admin,
      request.id,
      version.id,
      { lease_token: lease.leaseToken, expected_current_version_id: removed.id },
      "test",
    );
    request = await requests.getDeliveryRequest(user, request.id);
    await publish(restored.id);
    expect(
      (await sql.query("SELECT id FROM hub.task_node_identities WHERE node_ref='n_TASK001'"))
        .rows[0],
    ).toEqual(original);
    expect(
      (await graphs.getGraph(user, request.id)).nodes.find((node) => node.ref === "n_TASK001"),
    ).toMatchObject({ metadata: { comment_count: 1 } });
    expect(
      (await executions.get(user, request.id)).nodes.find((node) => node.node_ref === "n_TASK001"),
    ).toMatchObject({ status: "implementing" });
  });
  it("revalidates the candidate at publication and leaves first approval intact on failure", async () => {
    const { version } = await candidate();
    const change = await review(version.id);
    await workflow.command(
      user,
      request.id,
      change.id,
      { action: "confirm", candidate_version_id: version.id, expected_lock_version: 0 },
      "test",
    );
    // Simulate database corruption outside the application; production API never updates versions.
    const corrupt = payload();
    corrupt.graph.edges = [];
    await sql.query("UPDATE hub.delivery_request_versions SET version_payload=$1 WHERE id=$2", [
      corrupt,
      version.id,
    ]);
    await expect(
      workflow.command(
        admin,
        request.id,
        change.id,
        { action: "confirm", candidate_version_id: version.id, expected_lock_version: 1 },
        "test",
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect((await graphs.getGraph(user, request.id)).nodes).toHaveLength(0);
    expect(
      (await workflow.getChange(user, request.id, change.id)).change.adminConfirmedVersionId,
    ).toBeNull();
  });
  it("serializes publication with concurrent comments and retains comment counts", async () => {
    const { version, lease } = await candidate();
    await publish(version.id);
    const next = await workflow.save(
      admin,
      request.id,
      {
        payload: payload("Next"),
        lease_token: lease.leaseToken,
        expected_current_version_id: version.id,
        is_autosaved: false,
      },
      "test",
    );
    request = await requests.getDeliveryRequest(user, request.id);
    const change = await review(next.id);
    await workflow.command(
      user,
      request.id,
      change.id,
      { action: "confirm", candidate_version_id: next.id, expected_lock_version: 0 },
      "test",
    );
    const developerProfileId = await createDeveloperProfile();
    await Promise.all([
      workflow.command(
        admin,
        request.id,
        change.id,
        { action: "confirm", candidate_version_id: next.id, expected_lock_version: 1 },
        "test",
      ),
      new TaskDiscussionService(transaction).createComment(
        admin,
        request.id,
        "n_TASK001",
        { developer_profile_id: developerProfileId, content: "Concurrent comment" },
        "test",
      ),
    ]);
    expect(
      (await graphs.getGraph(user, request.id)).nodes.find((node) => node.ref === "n_TASK001")!
        .metadata.comment_count,
    ).toBe(1);
  });
  it("creates a real initial version atomically and preserves historical snapshots", async () => {
    const initial = await workflow.getVersion(user, request.id, request.currentVersionId);
    expect(request.publishedVersionId).toBe(initial.id);
    await candidate();
    expect((await workflow.getVersion(user, request.id, initial.id)).versionPayload).toEqual({
      schema_version: "task-graph-version/v1",
      graph: { nodes: [], edges: [] },
    });
    expect((await requests.getDeliveryRequest(user, request.id)).title).toBe("Initial");
  });
  it("grants only one lease under concurrent acquisition, including same-admin tabs", async () => {
    const results = await Promise.allSettled([
      workflow.acquireLease(admin, request.id),
      workflow.acquireLease(admin, request.id),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
  });
  it("lets a Hub user lease the workspace, save a version and restore history", async () => {
    const initialVersionId = request.currentVersionId;
    const lease = await workflow.acquireLease(user, request.id);
    expect(lease).toMatchObject({ editorType: "user", editorId: user.id });

    const saved = await workflow.save(
      user,
      request.id,
      {
        payload: payload(),
        lease_token: lease.leaseToken,
        expected_current_version_id: initialVersionId,
        is_autosaved: false,
      },
      "test",
    );
    expect(saved).toMatchObject({ createdByType: "user", createdById: user.id });

    const restored = await workflow.restore(
      user,
      request.id,
      initialVersionId,
      { lease_token: lease.leaseToken, expected_current_version_id: saved.id },
      "test",
    );
    expect(restored).toMatchObject({
      createdByType: "user",
      createdById: user.id,
      versionPayload: { graph: { nodes: [], edges: [] } },
    });
  });
  it("rejects old tokens after expiration and takeover and never discloses the token in workspace", async () => {
    const old = await workflow.acquireLease(admin, request.id);
    await sql.query(
      "UPDATE hub.delivery_request_edit_leases SET expires_at = clock_timestamp() - interval '1 second'",
    );
    const next = await workflow.acquireLease(admin, request.id);
    expect(next.leaseToken).not.toBe(old.leaseToken);
    await expect(workflow.renewLease(admin, request.id, old.leaseToken)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      workflow.save(
        admin,
        request.id,
        {
          payload: payload(),
          lease_token: old.leaseToken,
          expected_current_version_id: request.currentVersionId,
          is_autosaved: true,
        },
        "test",
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect((await workflow.workspace(user, request.id)).lease).not.toHaveProperty("leaseToken");
  });
  it("allows only one concurrent save of the same expected current", async () => {
    const lease = await workflow.acquireLease(admin, request.id);
    const save = () =>
      workflow.save(
        admin,
        request.id,
        {
          payload: payload(),
          lease_token: lease.leaseToken,
          expected_current_version_id: request.currentVersionId,
          is_autosaved: true,
        },
        "test",
      );
    const results = await Promise.allSettled([save(), save()]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const listed = (await workflow.listVersions(user, request.id, { limit: 100 })).items;
    expect(listed).toHaveLength(2);
    expect(listed[0]).not.toHaveProperty("versionPayload");
    expect(listed[0]).toHaveProperty("contentHash");
  });
  it("saves incomplete drafts but refuses to submit them for review", async () => {
    const incomplete = payload();
    incomplete.graph.edges = [];
    const { version } = await candidate(incomplete);
    await expect(review(version.id)).rejects.toMatchObject({ status: 400 });
    expect((await workflow.listChanges(user, request.id, { limit: 20 })).items).toHaveLength(0);
  });
  it("pins a candidate while editing advances; publishing does not rewind current", async () => {
    const { version, lease } = await candidate();
    const change = await review(version.id);
    const later = await workflow.save(
      admin,
      request.id,
      {
        payload: payload("Later"),
        lease_token: lease.leaseToken,
        expected_current_version_id: version.id,
        is_autosaved: true,
      },
      "test",
    );
    await workflow.command(
      user,
      request.id,
      change.id,
      { action: "confirm", candidate_version_id: version.id, expected_lock_version: 0 },
      "test",
    );
    const applied = await workflow.command(
      admin,
      request.id,
      change.id,
      { action: "confirm", candidate_version_id: version.id, expected_lock_version: 1 },
      "test",
    );
    expect(applied.status).toBe("applied");
    const actual = await requests.getDeliveryRequest(user, request.id);
    expect(actual.currentVersionId).toBe(later.id);
    expect(actual.publishedVersionId).toBe(version.id);
    expect(actual.title).toBe("Initial");
    expect(actual.status).toBe("developing");
    expect((await graphs.getGraph(user, request.id)).nodes).toHaveLength(2);
  });
  it("tracks proposed-node execution independently and preserves it when the structure is published", async () => {
    const { version } = await candidate();
    const developerId = await createDeveloperProfile();
    expect((await graphs.getGraph(user, request.id)).nodes).toHaveLength(0);
    expect(
      (await executions.get(user, request.id)).nodes.find((node) => node.node_ref === "n_TASK001"),
    ).toMatchObject({ status: "not_started", lock_version: 0 });
    const updated = await executions.update(
      admin,
      request.id,
      "n_TASK001",
      {
        expected_lock_version: 0,
        status: "designing",
        assignee_developer_profile_ids: [developerId],
      },
      "test",
    );
    expect(updated).toMatchObject({
      status: "designing",
      assignee_developer_profile_ids: [developerId],
      lock_version: 1,
    });
    await expect(
      executions.update(
        admin,
        request.id,
        "n_TASK001",
        { expected_lock_version: 0, status: "completed" },
        "test",
      ),
    ).rejects.toMatchObject({ status: 409 });
    await publish(version.id);
    const graphNode = (await graphs.getGraph(user, request.id)).nodes.find(
      (node) => node.ref === "n_TASK001",
    )!;
    expect(graphNode.attributes).not.toHaveProperty("status");
    expect(
      (await executions.get(user, request.id)).nodes.find((node) => node.node_ref === "n_TASK001"),
    ).toMatchObject({ status: "designing", assignee_developer_profile_ids: [developerId] });
    expect(
      (
        await sql.query<{ assignee_developer_profile_ids: string[] }>(
          "SELECT assignee_developer_profile_ids FROM hub.task_node_execution_states",
        )
      ).rows[0]?.assignee_developer_profile_ids,
    ).toEqual([developerId]);
  });
  it("clears approvals on replacement and rejects confirmations for another version", async () => {
    const { version, lease } = await candidate();
    const change = await review(version.id);
    await workflow.command(
      user,
      request.id,
      change.id,
      { action: "confirm", candidate_version_id: version.id, expected_lock_version: 0 },
      "test",
    );
    const later = await workflow.save(
      admin,
      request.id,
      {
        payload: payload("Changed"),
        lease_token: lease.leaseToken,
        expected_current_version_id: version.id,
        is_autosaved: false,
      },
      "test",
    );
    const replaced = await workflow.command(
      admin,
      request.id,
      change.id,
      { action: "replace_candidate", candidate_version_id: later.id, expected_lock_version: 1 },
      "test",
    );
    expect(replaced.userConfirmedVersionId).toBeNull();
    expect(replaced.adminConfirmedVersionId).toBeNull();
    await expect(
      workflow.command(
        user,
        request.id,
        change.id,
        { action: "confirm", candidate_version_id: version.id, expected_lock_version: 2 },
        "test",
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it("serializes concurrent approvals and makes applied retries idempotent", async () => {
    const { version } = await candidate();
    const change = await review(version.id);
    const results = await Promise.allSettled(
      [user, admin].map((actor) =>
        workflow.command(
          actor,
          request.id,
          change.id,
          { action: "confirm", candidate_version_id: version.id, expected_lock_version: 0 },
          "test",
        ),
      ),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const current = (await workflow.getChange(user, request.id, change.id)).change;
    const actor = current.userConfirmedVersionId ? admin : user;
    const applied = await workflow.command(
      actor,
      request.id,
      change.id,
      { action: "confirm", candidate_version_id: version.id, expected_lock_version: 1 },
      "test",
    );
    const again = await workflow.command(
      actor,
      request.id,
      change.id,
      { action: "confirm", candidate_version_id: version.id, expected_lock_version: 0 },
      "test",
    );
    expect(again).toEqual(applied);
  });
  it("allows only one open review and only its creator can withdraw", async () => {
    const { version } = await candidate();
    const results = await Promise.allSettled([review(version.id), review(version.id)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const change = (await workflow.listChanges(user, request.id, { limit: 20 })).items[0]!;
    await expect(
      workflow.command(
        admin,
        request.id,
        change.id,
        { action: "withdraw", expected_lock_version: 0 },
        "test",
      ),
    ).rejects.toMatchObject({ status: 403 });
    await workflow.command(
      user,
      request.id,
      change.id,
      { action: "withdraw", expected_lock_version: 0 },
      "test",
    );
    expect((await review(version.id)).id).not.toBe(change.id);
  });
  it("requires a new candidate after requesting changes and clears old confirmations", async () => {
    const { version } = await candidate();
    const change = await review(version.id);
    await workflow.command(
      user,
      request.id,
      change.id,
      { action: "confirm", candidate_version_id: version.id, expected_lock_version: 0 },
      "test",
    );
    const rejected = await workflow.command(
      admin,
      request.id,
      change.id,
      { action: "request_changes", feedback: "Clarify scope", expected_lock_version: 1 },
      "test",
    );
    expect(rejected.userConfirmedAt).toBeNull();
    await expect(
      workflow.command(
        admin,
        request.id,
        change.id,
        {
          action: "replace_candidate",
          candidate_version_id: version.id,
          expected_lock_version: 2,
        },
        "test",
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      workflow.command(
        admin,
        request.id,
        change.id,
        { action: "confirm", candidate_version_id: version.id, expected_lock_version: 2 },
        "test",
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it("preserves execution fields, assignments and comments through publishing and restoration", async () => {
    const { version, lease } = await candidate();
    await publish(version.id);
    const developerId = await createDeveloperProfile();
    await executions.update(
      admin,
      request.id,
      "n_TASK001",
      {
        expected_lock_version: 0,
        status: "implementing",
        priority: "urgent",
        planned_start_at: "2026-11-01T00:00:00Z",
        assignee_developer_profile_ids: [developerId],
      },
      "test",
    );
    await new TaskDiscussionService(transaction).createComment(
      admin,
      request.id,
      "n_TASK001",
      { developer_profile_id: developerId, content: "Keep this" },
      "test",
    );
    const originalNode = (
      await sql.query("SELECT id FROM hub.task_node_identities WHERE node_ref='n_TASK001'")
    ).rows[0] as { id: string };
    const nextPayload = payload("Next");
    nextPayload.graph.nodes[0]!.attributes.title = "Renamed";
    const next = await workflow.save(
      admin,
      request.id,
      {
        payload: nextPayload,
        lease_token: lease.leaseToken,
        expected_current_version_id: version.id,
        is_autosaved: false,
      },
      "test",
    );
    request = await requests.getDeliveryRequest(user, request.id);
    await publish(next.id);
    const graph = await graphs.getGraph(user, request.id);
    expect(graph.nodes.find((node) => node.ref === "n_TASK001")).toMatchObject({
      attributes: { title: "Renamed" },
      metadata: { comment_count: 1 },
    });
    expect(
      (await executions.get(user, request.id)).nodes.find((node) => node.node_ref === "n_TASK001"),
    ).toMatchObject({
      status: "implementing",
      priority: "urgent",
      assignee_developer_profile_ids: [developerId],
    });
    expect(
      (await sql.query("SELECT id FROM hub.task_node_identities WHERE node_ref='n_TASK001'"))
        .rows[0],
    ).toEqual(originalNode);
    const restored = await workflow.restore(
      admin,
      request.id,
      version.id,
      { lease_token: lease.leaseToken, expected_current_version_id: next.id },
      "test",
    );
    expect(restored.id).not.toBe(version.id);
    expect(restored.versionPayload).toEqual(version.versionPayload);
  });
  it("rolls back projection, pointers, approvals and audit when publication fails late", async () => {
    const { version } = await candidate();
    const change = await review(version.id);
    await workflow.command(
      user,
      request.id,
      change.id,
      { action: "confirm", candidate_version_id: version.id, expected_lock_version: 0 },
      "test",
    );
    const failing = new WorkflowService({
      run: (operation) =>
        transaction.run((repos) =>
          operation({
            ...repos,
            audits: {
              append: async () => {
                throw errors.conflict;
              },
            },
          }),
        ),
    });
    await expect(
      failing.command(
        admin,
        request.id,
        change.id,
        { action: "confirm", candidate_version_id: version.id, expected_lock_version: 1 },
        "test",
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect((await workflow.getChange(user, request.id, change.id)).change).toMatchObject({
      status: "waiting_review",
      adminConfirmedVersionId: null,
      lockVersion: 1,
    });
    expect((await graphs.getGraph(user, request.id)).nodes).toHaveLength(0);
    expect((await requests.getDeliveryRequest(user, request.id)).publishedVersionId).toBe(
      request.publishedVersionId,
    );
  });
  it("rejects cross-request versions and unauthorized members", async () => {
    const { version } = await candidate();
    const other = await requests.createDeliveryRequest(
      user,
      organizationId,
      { title: "Other", description: "" },
      "test",
    );
    await expect(
      workflow.createChange(
        admin,
        other.id,
        {
          candidate_version_id: version.id,
          expected_published_version_id: other.publishedVersionId,
        },
        "test",
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      workflow.workspace({ type: "user", id: crypto.randomUUID() }, request.id),
    ).rejects.toMatchObject({ status: 404 });
  });
  it("saves Agent versions optimistically, deduplicates retries and prohibits approval", async () => {
    const input = {
      payload: payload(),
      expected_current_version_id: request.currentVersionId,
      is_autosaved: false,
      source_agent_analysis_id: crypto.randomUUID(),
    };
    const version = await workflow.save(agent, request.id, input, "test");
    const later = await workflow.save(
      agent,
      request.id,
      {
        ...input,
        source_agent_analysis_id: crypto.randomUUID(),
        expected_current_version_id: version.id,
        payload: payload("Later"),
      },
      "test",
    );
    await expect(
      workflow.save(
        agent,
        request.id,
        {
          ...input,
          source_agent_analysis_id: crypto.randomUUID(),
          payload: payload("Stale"),
        },
        "test",
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect((await workflow.save(agent, request.id, input, "test")).id).toBe(version.id);
    expect((await requests.getDeliveryRequest(user, request.id)).currentVersionId).toBe(later.id);
    const change = await review(version.id);
    await expect(
      workflow.command(
        agent,
        request.id,
        change.id,
        { action: "confirm", candidate_version_id: version.id, expected_lock_version: 0 },
        "test",
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("paginates immutable history without duplicates and rejects invalid cursors", async () => {
    await candidate();
    const first = await workflow.listVersions(user, request.id, { limit: 1 });
    const second = await workflow.listVersions(user, request.id, {
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(first.items[0]!.id).not.toBe(second.items[0]!.id);
    expect(second.nextCursor).toBeNull();
    await expect(
      workflow.listVersions(user, request.id, { limit: 1, cursor: "garbage" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("lets the Admin CLI read context and restore a historical version without a lease", async () => {
    const { version: first } = await candidate(payload("First plan"));
    const after = await requests.getDeliveryRequest(user, request.id);
    const second = await workflow.submitVersion(
      user,
      request.id,
      {
        expected_current_version_id: after.currentVersionId,
        source: { type: "payload", payload: payload("Second plan") },
      },
      "test",
    );

    const context = await contexts.get(admin, request.id);
    expect(context.currentUserRole).toBeNull();
    expect(context.organization.id).toBe(organizationId);
    expect(context.current.id).toBe(second.id);

    const restored = await workflow.submitVersion(
      admin,
      request.id,
      { expected_current_version_id: second.id, source: { type: "version", version_id: first.id } },
      "test",
    );
    expect(restored).toMatchObject({
      createdByType: "admin",
      description: `Restored from ${first.id}`,
      contentHash: first.contentHash,
    });
    expect((await requests.getDeliveryRequest(admin, request.id)).currentVersionId).toBe(
      restored.id,
    );

    await expect(
      workflow.submitVersion(
        admin,
        request.id,
        {
          expected_current_version_id: second.id,
          source: { type: "version", version_id: first.id },
        },
        "stale",
      ),
    ).rejects.toMatchObject({ status: 409 });

    const other = await requests.createDeliveryRequest(
      user,
      organizationId,
      { title: "Other", description: "" },
      "test",
    );
    await expect(
      workflow.submitVersion(
        admin,
        request.id,
        {
          expected_current_version_id: restored.id,
          source: { type: "version", version_id: other.currentVersionId },
        },
        "foreign",
      ),
    ).rejects.toMatchObject({ status: 404 });
  });
});
