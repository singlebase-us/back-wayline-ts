/* eslint-disable @typescript-eslint/unbound-method -- service methods are Vitest mocks */
import { describe, it, expect, vi } from "vitest";
import { mockPort } from "@wayline/testing";
import { ActorType } from "@wayline/common/identity";
import { createHubApp, type HubServices } from "../../../platform/bootstrap/app";
import type { DeliveryRequestService } from "../service/delivery-request-service";
import { WorkflowService } from "../service/workflow-service";
import type { TaskGraphService } from "../../task-graph/service/task-graph-service";
import type { TaskExecutionService } from "../../task-execution/service/task-execution-service";
import type { TaskDiscussionService } from "../../task-discussion/service/task-discussion-service";
import type { OrganizationService } from "../../organization/service/organization-service";
import type { DeveloperProfileService } from "../../developer-profile/service/developer-profile-service";
import { createHubOpenApiDocument } from "../../../openapi";
const id = "10000000-0000-4000-8000-000000000001";
const versionId = "20000000-0000-4000-8000-000000000001";
const organizationId = "30000000-0000-4000-8000-000000000001";
function fixture() {
  const services: HubServices = {
    workflow: mockPort<WorkflowService>(),
    deliveryRequests: mockPort<DeliveryRequestService>(),
    taskGraphs: mockPort<TaskGraphService>(),
    taskExecutions: mockPort<TaskExecutionService>(),
    taskDiscussions: mockPort<TaskDiscussionService>(),
    organizations: mockPort<OrganizationService>(),
    developerProfiles: mockPort<DeveloperProfileService>(),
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

  it("requires CLI context and an explicit Organization for Agent content updates", async () => {
    const { app, services } = fixture();
    const sessionId = "40000000-0000-4000-8000-000000000001";
    vi.mocked(services.deliveryRequests.updateContent).mockResolvedValue({
      id,
      organizationId,
      taskGroupId: versionId,
      title: "Agent renamed",
      description: "Updated through the Agent API",
      status: "planning",
      currentVersionId: versionId,
      publishedVersionId: versionId,
      lockVersion: 1,
      userId: id,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const path = `/api/v1/agent/organizations/${organizationId}/delivery-requests/${id}`;
    const input = {
      title: "Agent renamed",
      description: "Updated through the Agent API",
      expected_lock_version: 0,
    };

    const missingCliContext = await app.request(path, body(input, { "X-User-ID": id }, "PATCH"));
    expect(missingCliContext.status).toBe(401);
    expect(services.deliveryRequests.updateContent).not.toHaveBeenCalled();

    const response = await app.request(
      path,
      body(
        input,
        {
          "X-User-ID": id,
          "X-Auth-Client-ID": "wayline-cli",
          "X-Auth-Session-ID": sessionId,
        },
        "PATCH",
      ),
    );
    expect(response.status).toBe(200);
    expect(services.deliveryRequests.updateContent).toHaveBeenCalledWith(
      { type: ActorType.HubUser, id },
      id,
      input,
      expect.any(String),
      { expectedOrganizationId: organizationId },
    );

    const paths = createHubOpenApiDocument().paths!;
    expect(
      paths["/api/v1/agent/organizations/{organizationId}/delivery-requests/{deliveryRequestId}"]
        ?.patch,
    ).toBeDefined();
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
    expect(
      (
        await app.request(
          `/api/v1/delivery-requests/${id}/changes/${versionId}/commands`,
          body({
            action: "replace_candidate",
            candidate_version_id: versionId,
            expected_lock_version: 0,
          }),
        )
      ).status,
    ).toBe(400);
    expect(services.workflow.command).not.toHaveBeenCalled();
    const paths = createHubOpenApiDocument().paths!;
    expect(paths["/api/v1/delivery-requests/{id}/versions"]?.post).toBeDefined();
    expect(paths["/api/v1/delivery-requests/{id}/edit-lease"]?.post).toBeDefined();
    expect(paths["/api/v1/delivery-requests/{id}/edit-lease"]?.put).toBeDefined();
    expect(paths["/api/v1/delivery-requests/{id}/edit-lease"]?.delete).toBeDefined();
    expect(
      paths["/api/v1/delivery-requests/{id}/versions/{versionId}/restore"]?.post,
    ).toBeDefined();
  });
  it("keeps Agent lease and restore access and user candidate replacement forbidden", async () => {
    const run = vi.fn();
    const service = new WorkflowService({ run });
    const user = { type: ActorType.HubUser, id };
    const input = {
      payload,
      lease_token: id,
      expected_current_version_id: versionId,
      is_autosaved: false,
    };
    await expect(
      service.command(
        user,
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
});
