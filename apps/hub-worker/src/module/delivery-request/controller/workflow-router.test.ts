/* eslint-disable @typescript-eslint/unbound-method -- service methods are Vitest mocks */
import { describe, it, expect, vi } from "vitest";
import { mockPort } from "@wayline/testing";
import { ActorType } from "@wayline/common/identity";
import { createHubApp, type HubServices } from "../../../platform/bootstrap/app";
import type { DeliveryRequestService } from "../service/delivery-request-service";
import { WorkflowService } from "../service/workflow-service";
import type { TaskGraphService } from "../../task-graph/service/task-graph-service";
import type { TaskExecutionService } from "../../task-execution/service/task-execution-service";
import type { ServicePointService } from "../../service-point/service/service-point-service";
import type { TaskDiscussionService } from "../../task-discussion/service/task-discussion-service";
import type { OrganizationService } from "../../organization/service/organization-service";
import type { InvitationService } from "../../organization/service/invitation-service";
import type { DeveloperProfileService } from "../../developer-profile/service/developer-profile-service";
import type { DeliveryRequestContextQuery } from "../service/delivery-request-context-query";
import type { WorkflowRepositories } from "../../shared/app/transaction";
import { createHubOpenApiDocument } from "../../../openapi";
const id = "10000000-0000-4000-8000-000000000001";
const versionId = "20000000-0000-4000-8000-000000000001";
const organizationId = "30000000-0000-4000-8000-000000000001";
function fixture() {
  const services: HubServices = {
    workflow: mockPort<WorkflowService>(),
    deliveryRequests: mockPort<DeliveryRequestService>(),
    deliveryRequestContext: mockPort<DeliveryRequestContextQuery>(),
    taskGraphs: mockPort<TaskGraphService>(),
    taskExecutions: mockPort<TaskExecutionService>(),
    taskDiscussions: mockPort<TaskDiscussionService>(),
    organizations: mockPort<OrganizationService>(),
    invitations: mockPort<InvitationService>(),
    developerProfiles: mockPort<DeveloperProfileService>(),
    servicePoints: mockPort<ServicePointService>(),
  };
  return {
    services,
    app: createHubApp({
      readiness: { check: async () => undefined },
      services,
      agentApiKey: "test-secret",
    }),
  };
}
const payload = {
  schema_version: "task-graph-version/v1" as const,
  graph: { nodes: [], edges: [] },
};
function body(
  value: unknown,
  headers: Record<string, string> = { "X-User-ID": id },
  method = "POST",
) {
  return {
    method,
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(value),
  };
}
describe("workflow HTTP contracts", () => {
  it("updates display content through the independent admin endpoint", async () => {
    const { app, services } = fixture();
    vi.mocked(services.deliveryRequests.updateContent).mockResolvedValue({
      id,
      organizationId,
      taskGroupId: versionId,
      title: "Renamed",
      description: "Updated display text",
      status: "planning" as const,
      currentVersionId: versionId,
      publishedVersionId: versionId,
      lockVersion: 1,
      userId: id,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const response = await app.request(
      `/api/v1/admin/delivery-requests/${id}/content`,
      body(
        { title: "Renamed", description: "Updated display text", expected_lock_version: 0 },
        { "X-Admin-ID": id },
        "PATCH",
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { title: "Renamed", description: "Updated display text", lock_version: 1 },
    });
    expect(services.deliveryRequests.updateContent).toHaveBeenCalledWith(
      { type: ActorType.AdminUser, id },
      id,
      { title: "Renamed", description: "Updated display text", expected_lock_version: 0 },
      expect.any(String),
    );
  });

  it("allows Hub users to update display content through the User endpoint", async () => {
    const { app, services } = fixture();
    vi.mocked(services.deliveryRequests.updateContent).mockResolvedValue({
      id,
      organizationId,
      taskGroupId: versionId,
      title: "User renamed",
      description: "Updated by an organization member",
      status: "planning",
      currentVersionId: versionId,
      publishedVersionId: versionId,
      lockVersion: 1,
      userId: id,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const response = await app.request(
      `/api/v1/delivery-requests/${id}/content`,
      body(
        {
          title: "User renamed",
          description: "Updated by an organization member",
          expected_lock_version: 0,
        },
        { "X-User-ID": id },
        "PATCH",
      ),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { title: "User renamed", description: "Updated by an organization member" },
    });
    expect(services.deliveryRequests.updateContent).toHaveBeenCalledWith(
      { type: ActorType.HubUser, id },
      id,
      {
        title: "User renamed",
        description: "Updated by an organization member",
        expected_lock_version: 0,
      },
      expect.any(String),
    );
  });

  it("serves offline context and version submission through User APIs", async () => {
    const { app, services } = fixture();
    const at = new Date("2026-10-23T08:00:00.000Z");
    const request = {
      id,
      organizationId,
      taskGroupId: versionId,
      title: "Estimate checkout",
      description: "Analyze the repository and propose a task graph",
      status: "planning" as const,
      currentVersionId: versionId,
      publishedVersionId: versionId,
      lockVersion: 0,
      userId: id,
      isDeleted: false,
      createdAt: at,
      updatedAt: at,
    };
    const version = {
      id: versionId,
      deliveryRequestId: id,
      versionPayload: payload,
      contentHash: "00".repeat(32),
      name: null,
      description: null,
      isAutosaved: false,
      sourceAgentAnalysisId: null,
      createdByType: "user" as const,
      createdById: id,
      createdAt: at,
    };
    vi.mocked(services.deliveryRequestContext.get).mockResolvedValue({
      organization: {
        id: organizationId,
        ownerHubUserId: id,
        name: "Wayline",
        status: "active",
        isDeleted: false,
        createdAt: at,
        updatedAt: at,
      },
      currentUserRole: "owner",
      request,
      current: version,
      published: null,
      openChange: null,
    });
    vi.mocked(services.workflow.submitVersion).mockResolvedValue(version);

    const context = await app.request(
      `/api/v1/delivery-requests/${id}/context?organization_id=${organizationId}`,
      { headers: { "X-User-ID": id } },
    );
    expect(context.status).toBe(200);
    expect(await context.json()).toMatchObject({
      data: {
        organization: { id: organizationId, current_user_role: "owner" },
        delivery_request: { id, current_version_id: versionId },
        current_version: { id: versionId },
        published_version: null,
        open_change: null,
      },
    });
    // Older CLIs still send organization_id; the Hub ignores it and derives the organization.
    expect(services.deliveryRequestContext.get).toHaveBeenCalledWith(
      { type: ActorType.HubUser, id },
      id,
    );

    const input = { expected_current_version_id: versionId, source: { type: "payload", payload } };
    const submission = await app.request(
      `/api/v1/delivery-requests/${id}/version-submissions?organization_id=${organizationId}`,
      body(input),
    );
    expect(submission.status).toBe(201);
    expect(services.workflow.submitVersion).toHaveBeenCalledWith(
      { type: ActorType.HubUser, id },
      id,
      input,
      expect.any(String),
    );

    const paths = createHubOpenApiDocument().paths!;
    expect(paths["/api/v1/delivery-requests/{id}/context"]?.get).toBeDefined();
    expect(paths["/api/v1/delivery-requests/{id}/version-submissions"]?.post).toBeDefined();
    expect(Object.keys(paths).some((path) => path.startsWith("/api/v1/agent/"))).toBe(false);

    // The User offline entry accepts only full payloads; restoring history stays an Admin source.
    const restoreAsUser = await app.request(
      `/api/v1/delivery-requests/${id}/version-submissions`,
      body({
        expected_current_version_id: versionId,
        source: { type: "version", version_id: versionId },
      }),
    );
    expect(restoreAsUser.status).toBe(400);
    expect(services.workflow.submitVersion).toHaveBeenCalledTimes(1);

    // Admin CLI: the same context without a membership role, and payload or historical sources.
    const adminHeaders = { "X-Admin-ID": id };
    vi.mocked(services.deliveryRequestContext.get).mockResolvedValue({
      ...(await services.deliveryRequestContext.get(null, id)),
      currentUserRole: null,
    });
    const adminContext = await app.request(`/api/v1/admin/delivery-requests/${id}/context`, {
      headers: adminHeaders,
    });
    expect(adminContext.status).toBe(200);
    const adminBody = await adminContext.json<{
      data: { organization: Record<string, unknown> };
    }>();
    expect(adminBody.data.organization).toMatchObject({ id: organizationId, name: "Wayline" });
    expect(adminBody.data.organization).not.toHaveProperty("current_user_role");
    expect(services.deliveryRequestContext.get).toHaveBeenLastCalledWith(
      { type: ActorType.AdminUser, id },
      id,
    );

    for (const source of [
      { type: "payload", payload },
      { type: "version", version_id: versionId },
    ]) {
      const adminInput = { expected_current_version_id: versionId, source };
      const response = await app.request(
        `/api/v1/admin/delivery-requests/${id}/version-submissions`,
        body(adminInput, adminHeaders),
      );
      expect(response.status).toBe(201);
      expect(services.workflow.submitVersion).toHaveBeenLastCalledWith(
        { type: ActorType.AdminUser, id },
        id,
        adminInput,
        expect.any(String),
      );
    }
    expect(paths["/api/v1/admin/delivery-requests/{id}/context"]?.get).toBeDefined();
    expect(paths["/api/v1/admin/delivery-requests/{id}/version-submissions"]?.post).toBeDefined();

    const adminAsUser = await app.request(`/api/v1/admin/delivery-requests/${id}/context`, {
      headers: { "X-User-ID": id },
    });
    expect(adminAsUser.status).toBe(403);
  });

  it("exposes lease, save and restore routes to Hub users", async () => {
    const { app, services } = fixture();
    const at = new Date();
    const lease = {
      deliveryRequestId: id,
      editorType: "user" as const,
      editorId: id,
      leaseToken: crypto.randomUUID(),
      expiresAt: at,
      acquiredAt: at,
      updatedAt: at,
    };
    const version = {
      id: versionId,
      deliveryRequestId: id,
      versionPayload: payload,
      contentHash: "00".repeat(32),
      name: null,
      description: null,
      isAutosaved: false,
      sourceAgentAnalysisId: null,
      createdByType: "user" as const,
      createdById: id,
      createdAt: at,
    };
    vi.mocked(services.workflow.acquireLease).mockResolvedValue(lease);
    vi.mocked(services.workflow.renewLease).mockResolvedValue(lease);
    vi.mocked(services.workflow.releaseLease).mockResolvedValue({ id });
    vi.mocked(services.workflow.save).mockResolvedValue(version);
    vi.mocked(services.workflow.restore).mockResolvedValue(version);

    expect(
      (
        await app.request(`/api/v1/delivery-requests/${id}/edit-lease`, {
          method: "POST",
          headers: { "X-User-ID": id },
        })
      ).status,
    ).toBe(200);
    for (const method of ["PUT", "DELETE"]) {
      expect(
        (
          await app.request(
            `/api/v1/delivery-requests/${id}/edit-lease`,
            body({ lease_token: id }, { "X-User-ID": id }, method),
          )
        ).status,
      ).toBe(200);
    }
    expect(
      (
        await app.request(
          `/api/v1/delivery-requests/${id}/versions`,
          body({ payload, expected_current_version_id: versionId, lease_token: id }),
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await app.request(
          `/api/v1/delivery-requests/${id}/versions/${versionId}/restore`,
          body({ expected_current_version_id: versionId, lease_token: id }),
        )
      ).status,
    ).toBe(201);
    expect(services.workflow.acquireLease).toHaveBeenCalledWith(
      { type: ActorType.HubUser, id },
      id,
    );
    expect(services.workflow.save).toHaveBeenCalledWith(
      { type: ActorType.HubUser, id },
      id,
      expect.objectContaining({ payload, lease_token: id }),
      expect.any(String),
    );
    expect(services.workflow.restore).toHaveBeenCalledWith(
      { type: ActorType.HubUser, id },
      id,
      versionId,
      { expected_current_version_id: versionId, lease_token: id },
      expect.any(String),
    );
    const change = {
      id: versionId,
      deliveryRequestId: id,
      baselineVersionId: id,
      candidateVersionId: versionId,
      status: "waiting_review" as const,
      userConfirmedVersionId: null,
      userConfirmedAt: null,
      adminConfirmedVersionId: null,
      adminConfirmedBy: null,
      adminConfirmedAt: null,
      feedback: null,
      lockVersion: 1,
      createdByType: "user" as const,
      createdById: id,
      updatedByType: "user" as const,
      updatedById: id,
      appliedAt: null,
      withdrawnAt: null,
      createdAt: at,
      updatedAt: at,
    };
    vi.mocked(services.workflow.command).mockResolvedValue(change);
    const replacement = await app.request(
      `/api/v1/delivery-requests/${id}/changes/${versionId}/commands`,
      body({
        action: "replace_candidate",
        candidate_version_id: versionId,
        expected_lock_version: 0,
      }),
    );
    expect(replacement.status).toBe(200);
    expect(services.workflow.command).toHaveBeenCalled();
    const paths = createHubOpenApiDocument().paths!;
    expect(paths["/api/v1/delivery-requests/{id}/versions"]?.post).toBeDefined();
    expect(paths["/api/v1/delivery-requests/{id}/edit-lease"]?.post).toBeDefined();
    expect(paths["/api/v1/delivery-requests/{id}/edit-lease"]?.put).toBeDefined();
    expect(paths["/api/v1/delivery-requests/{id}/edit-lease"]?.delete).toBeDefined();
    expect(
      paths["/api/v1/delivery-requests/{id}/versions/{versionId}/restore"]?.post,
    ).toBeDefined();
  });
  it("keeps legacy Agent identities away from online editing and review commands", async () => {
    const run = vi.fn();
    const service = new WorkflowService({ run });
    const input = {
      payload,
      lease_token: id,
      expected_current_version_id: versionId,
      is_autosaved: false,
    };
    await expect(
      service.command(
        { type: "agent", id },
        id,
        id,
        {
          action: "replace_candidate",
          expected_lock_version: 0,
          candidate_version_id: versionId,
        },
        "test",
      ),
    ).rejects.toMatchObject({ status: 403 });
    for (const operation of [
      () => service.acquireLease({ type: "agent", id }, id),
      () => service.renewLease({ type: "agent", id }, id, id),
      () => service.releaseLease({ type: "agent", id }, id, id),
      () => service.restore({ type: "agent", id }, id, versionId, input, "test"),
      () =>
        service.submitVersion(
          { type: "agent", id },
          id,
          { expected_current_version_id: versionId, source: { type: "payload", payload } },
          "test",
        ),
    ])
      await expect(operation()).rejects.toMatchObject({ status: 403 });
    expect(run).not.toHaveBeenCalled();
  });
  it("maps Hub user and admin save requests to the service with a trusted identity", async () => {
    const { app, services } = fixture();
    vi.mocked(services.workflow.save).mockResolvedValue({
      id: versionId,
      deliveryRequestId: id,
      versionPayload: payload,
      contentHash: "00".repeat(32),
      name: null,
      description: null,
      isAutosaved: false,
      sourceAgentAnalysisId: null,
      createdByType: "admin",
      createdById: id,
      createdAt: new Date(),
    });
    for (const type of [ActorType.HubUser, ActorType.AdminUser]) {
      const response = await app.request(
        `/api/v1/${type === ActorType.AdminUser ? "admin/" : ""}delivery-requests/${id}/versions`,
        body(
          { payload, expected_current_version_id: versionId, lease_token: id },
          { [type === ActorType.AdminUser ? "X-Admin-ID" : "X-User-ID"]: id },
        ),
      );
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({
        data: { id: versionId, delivery_request_id: id, version_payload: payload },
      });
      expect(services.workflow.save).toHaveBeenLastCalledWith(
        { type, id },
        id,
        expect.objectContaining({ payload, is_autosaved: false }),
        expect.any(String),
      );
    }
  });
  it("rejects spoofed approvals, unknown contract fields and execution scope changes", async () => {
    const { app, services } = fixture();
    expect(
      (
        await app.request(
          `/api/v1/admin/delivery-requests/${id}/changes/${versionId}/commands`,
          body({ action: "confirm", candidate_version_id: versionId, expected_lock_version: 0 }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(
          `/api/v1/admin/delivery-requests/${id}/versions`,
          body(
            {
              payload,
              expected_current_version_id: versionId,
              lease_token: id,
              source_agent_analysis_id: id,
            },
            { "X-Admin-ID": id },
          ),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request(
          `/api/v1/admin/delivery-requests/${id}/task-execution/nodes/n_TASK001`,
          body({ expected_lock_version: 0, estimated_minutes: 10 }, { "X-Admin-ID": id }, "PATCH"),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request(
          `/api/v1/admin/delivery-requests/${id}/task-nodes/n_TASK001/execution`,
          body({ status: "implementing" }, { "X-Admin-ID": id }, "PATCH"),
        )
      ).status,
    ).toBe(404);
    expect(services.workflow.command).not.toHaveBeenCalled();
  });
  it("exposes execution through the new document API with optimistic locking", async () => {
    const { app, services } = fixture();
    const execution = {
      node_ref: "n_TASK001",
      status: "implementing" as const,
      priority: "high" as const,
      planned_start_at: null,
      assignee_developer_profile_ids: [id],
      lock_version: 2,
      updated_at: new Date().toISOString(),
    };
    vi.mocked(services.taskExecutions.get).mockResolvedValue({
      schema_version: "task-execution-document/v1",
      delivery_request_id: id,
      nodes: [execution],
    });
    vi.mocked(services.taskExecutions.update).mockResolvedValue(execution);
    const read = await app.request(`/api/v1/admin/delivery-requests/${id}/task-execution`, {
      headers: { "X-Admin-ID": id },
    });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      data: { schema_version: "task-execution-document/v1", nodes: [execution] },
    });
    const updated = await app.request(
      `/api/v1/admin/delivery-requests/${id}/task-execution/nodes/n_TASK001`,
      body({ expected_lock_version: 1, status: "implementing" }, { "X-Admin-ID": id }, "PATCH"),
    );
    expect(updated.status).toBe(200);
    expect(services.taskExecutions.update).toHaveBeenCalledWith(
      { type: ActorType.AdminUser, id },
      id,
      "n_TASK001",
      { expected_lock_version: 1, status: "implementing" },
      expect.any(String),
    );
  });
  it("protects Agent endpoints with a separate secret and derives the Agent identity server-side", async () => {
    const { app, services } = fixture();
    const input = {
      payload,
      expected_current_version_id: versionId,
      source_agent_analysis_id: id,
    };
    const endpoint = `/internal/v1/delivery-requests/${id}/versions`;
    expect((await app.request(endpoint, body(input))).status).toBe(401);
    expect(
      (await app.request(endpoint, body(input, { "X-Internal-API-Key": "wrong" }))).status,
    ).toBe(401);
    expect(
      (
        await app.request(
          endpoint,
          body({ ...input, lease_token: id }, { "X-Internal-API-Key": "test-secret" }),
        )
      ).status,
    ).toBe(400);
    vi.mocked(services.workflow.save).mockResolvedValue({
      id: versionId,
      deliveryRequestId: id,
      versionPayload: payload,
      contentHash: "00".repeat(32),
      name: null,
      description: null,
      isAutosaved: false,
      sourceAgentAnalysisId: id,
      createdByType: "agent",
      createdById: id,
      createdAt: new Date(),
    });
    expect(
      (
        await app.request(
          endpoint,
          body(input, { "X-Internal-API-Key": "test-secret", "X-Admin-ID": id }),
        )
      ).status,
    ).toBe(201);
    expect(services.workflow.save).toHaveBeenLastCalledWith(
      { type: "agent", id: "00000000-0000-4000-8000-000000000001" },
      id,
      { ...input, is_autosaved: false },
      expect.any(String),
    );
    expect(
      (
        await app.request(`/internal/v1/delivery-requests/${id}/edit-lease`, {
          method: "POST",
          headers: { "X-Internal-API-Key": "test-secret" },
        })
      ).status,
    ).toBe(404);
    expect(createHubOpenApiDocument().paths).not.toHaveProperty(
      "/internal/v1/delivery-requests/{id}/edit-lease",
    );
  });
  it("rejects unauthenticated workflow reads before entering a transaction", async () => {
    const { services } = fixture();
    const run = vi.fn();
    services.workflow = new WorkflowService({ run });
    const app = createHubApp({ services, readiness: { check: async () => undefined } });
    expect((await app.request(`/api/v1/delivery-requests/${id}/workspace`)).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });
  it("removes all legacy write routes and exposes versioned workflow in OpenAPI", async () => {
    const { app } = fixture();
    for (const suffix of ["revisions", "task-graph/mutations", "task-graph/draft"]) {
      expect(
        (await app.request(`/api/v1/admin/delivery-requests/${id}/${suffix}`, body({}))).status,
      ).toBe(404);
    }
    const document = createHubOpenApiDocument();
    expect(document.paths).toHaveProperty("/api/v1/delivery-requests/{id}/versions");
    expect(
      Object.keys(document.paths ?? {}).some((path) => /revisions|mutations|draft/.test(path)),
    ).toBe(false);
  });
  it("documents every Hub OpenAPI operation with a summary", () => {
    const document = createHubOpenApiDocument();
    const methods = ["get", "put", "post", "delete", "patch"] as const;
    const missingSummaries = Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
      methods.flatMap((method) => {
        const operation = item?.[method];
        return operation && !operation.summary ? [`${method.toUpperCase()} ${path}`] : [];
      }),
    );

    expect(missingSummaries).toEqual([]);
  });
  it("lists versions as metadata rows without graph payloads", async () => {
    const { app, services } = fixture();
    vi.mocked(services.workflow.listVersions).mockResolvedValue({
      items: [
        {
          id: versionId,
          deliveryRequestId: id,
          contentHash: "ab".repeat(32),
          name: null,
          description: null,
          isAutosaved: false,
          sourceAgentAnalysisId: null,
          createdByType: "user",
          createdById: id,
          createdAt: new Date("2026-10-25T00:00:00Z"),
        },
      ],
      nextCursor: null,
    });
    const response = await app.request(`/api/v1/delivery-requests/${id}/versions`, {
      headers: { "X-User-ID": id },
    });
    expect(response.status).toBe(200);
    const listed = await response.json<{ data: { items: Record<string, unknown>[] } }>();
    expect(listed.data.items[0]).not.toHaveProperty("version_payload");
    expect(listed.data.items[0]).toMatchObject({
      id: versionId,
      content_hash: "ab".repeat(32),
      is_autosaved: false,
    });
  });
  it("embeds the delivery request snapshot into the workspace payload", async () => {
    const at = new Date("2026-10-25T00:00:00Z");
    const { app, services } = fixture();
    vi.mocked(services.workflow.workspace).mockResolvedValue({
      request: {
        id,
        organizationId,
        taskGroupId: versionId,
        title: "Workspace title",
        description: "Workspace description",
        status: "planning" as const,
        currentVersionId: versionId,
        publishedVersionId: versionId,
        lockVersion: 3,
        userId: id,
        isDeleted: false,
        createdAt: at,
        updatedAt: at,
      },
      current: {
        id: versionId,
        deliveryRequestId: id,
        versionPayload: payload,
        contentHash: "ab".repeat(32),
        name: null,
        description: null,
        isAutosaved: false,
        sourceAgentAnalysisId: null,
        createdByType: "user" as const,
        createdById: id,
        createdAt: at,
      },
      published: {
        id: versionId,
        deliveryRequestId: id,
        versionPayload: payload,
        contentHash: "ab".repeat(32),
        name: null,
        description: null,
        isAutosaved: false,
        sourceAgentAnalysisId: null,
        createdByType: "user" as const,
        createdById: id,
        createdAt: at,
      },
      change: null,
      lease: null,
    });

    const response = await app.request(`/api/v1/delivery-requests/${id}/workspace`, {
      headers: { "X-User-ID": id },
    });
    expect(response.status).toBe(200);
    const workspace = await response.json<{ data: { request: Record<string, unknown> } }>();
    expect(workspace.data.request).toMatchObject({
      id,
      organization_id: organizationId,
      title: "Workspace title",
      status: "planning",
      lock_version: 3,
    });
  });
  it("serves workflow reads without the Delivery Request row lock but keeps it for commands", async () => {
    const at = new Date("2026-10-25T00:00:00Z");
    const request = {
      id,
      organizationId,
      taskGroupId: versionId,
      title: "T",
      description: "",
      status: "planning" as const,
      currentVersionId: versionId,
      publishedVersionId: versionId,
      lockVersion: 0,
      userId: id,
      isDeleted: false,
      createdAt: at,
      updatedAt: at,
    };
    const version = {
      id: versionId,
      deliveryRequestId: id,
      versionPayload: payload,
      contentHash: "ab".repeat(32),
      name: null,
      description: null,
      isAutosaved: false,
      sourceAgentAnalysisId: null,
      createdByType: "user" as const,
      createdById: id,
      createdAt: at,
    };
    const repos = {
      deliveryRequests: {
        findDeliveryRequest: vi.fn().mockResolvedValue(request),
        lockDeliveryRequest: vi.fn().mockResolvedValue(request),
      },
      organizationAccess: {
        exists: vi.fn().mockResolvedValue(true),
        hasMembership: vi.fn().mockResolvedValue(true),
      },
      workflow: {
        now: vi.fn().mockResolvedValue(at),
        findVersion: vi.fn().mockResolvedValue(version),
        findLease: vi.fn().mockResolvedValue(null),
        saveLease: vi.fn(),
        findOpenChange: vi.fn().mockResolvedValue(null),
        listVersions: vi.fn().mockResolvedValue([version]),
        listChanges: vi.fn().mockResolvedValue([]),
      },
    };
    const service = new WorkflowService({
      run: async <T>(operation: (repositories: WorkflowRepositories) => Promise<T>) =>
        operation(repos as unknown as WorkflowRepositories),
    });
    const actor = { type: "user" as const, id };
    await service.workspace(actor, id);
    await service.getVersion(actor, id, versionId);
    await service.listVersions(actor, id, { limit: 10 });
    await service.diff(actor, id, versionId, versionId);
    await service.listChanges(actor, id, { limit: 10 });
    expect(repos.deliveryRequests.findDeliveryRequest).toHaveBeenCalledTimes(5);
    expect(repos.deliveryRequests.lockDeliveryRequest).not.toHaveBeenCalled();
    await service.acquireLease(actor, id);
    expect(repos.deliveryRequests.lockDeliveryRequest).toHaveBeenCalledTimes(1);
  });
});
