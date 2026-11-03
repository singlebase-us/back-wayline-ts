/* eslint-disable @typescript-eslint/unbound-method -- service methods are Vitest mocks */
import { describe, expect, it, vi } from "vitest";
import { mockPort } from "@wayline/testing";
import { createHubApp, type HubServices } from "../../../platform/bootstrap/app";
import type { DeliveryRequestContextQuery } from "../../delivery-request/service/delivery-request-context-query";
import type { DeliveryRequestService } from "../../delivery-request/service/delivery-request-service";
import type { WorkflowService } from "../../delivery-request/service/workflow-service";
import type { DeveloperProfileService } from "../../developer-profile/service/developer-profile-service";
import type { InvitationService } from "../../organization/service/invitation-service";
import type { OrganizationService } from "../../organization/service/organization-service";
import type { TaskDiscussionService } from "../../task-discussion/service/task-discussion-service";
import type { TaskExecutionService } from "../../task-execution/service/task-execution-service";
import type { TaskGraphService } from "../../task-graph/service/task-graph-service";
import type { ServicePointAccount, ServicePointLedgerEntry } from "../domain/service-point";
import type { ServicePointService } from "../service/service-point-service";

const adminId = "e2e77051-e1ae-4733-a88c-326823c576d9";
const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const organizationId = "fb0a0ddb-5c65-43ad-8ea5-c9beeeae23ce";
const deliveryRequestId = "a4f5a41a-9fd9-407a-bfc6-b6eaf2b9d17f";
const createdAt = new Date("2026-11-03T08:00:00.000Z");

const account: ServicePointAccount = {
  organizationId,
  balancePoints: 1_710,
  lockVersion: 2,
  createdAt,
  updatedAt: createdAt,
};

const deductionEntry: ServicePointLedgerEntry = {
  id: "33851ab2-5a7c-4b6e-9f9a-0d9b6bbcf001",
  organizationId,
  kind: "task_deduction",
  points: -90,
  deliveryRequestId,
  taskNodeId: "97ec17e5-71b9-49c6-82ce-9cdacfa9e20f",
  workMinutes: 60,
  rateType: "weekend",
  multiplierBp: 15_000,
  note: "Saturday hotfix",
  actorAdminUserId: adminId,
  createdAt,
};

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
    app: createHubApp({ readiness: { check: async () => undefined }, services }),
  };
}

describe("service point HTTP contracts", () => {
  it("creates a deduction from an enum rate type and returns the node quota", async () => {
    const { app, services } = fixture();
    vi.mocked(services.servicePoints.deduct).mockResolvedValue({
      account,
      deduction: { entry: deductionEntry, nodeRef: "n_TASK001" },
      node: {
        nodeRef: "n_TASK001",
        estimatedMinutes: 300,
        deductedMinutes: 60,
        remainingMinutes: 240,
      },
    });

    const response = await app.request(
      `/api/v1/admin/delivery-requests/${deliveryRequestId}/task-graph/nodes/n_TASK001/deductions`,
      {
        method: "POST",
        headers: { "X-Admin-ID": adminId, "Content-Type": "application/json" },
        body: JSON.stringify({
          work_minutes: 60,
          rate_type: "weekend",
          note: " Saturday hotfix ",
          expected_lock_version: 1,
        }),
      },
    );

    expect(response.status).toBe(201);
    expect(services.servicePoints.deduct).toHaveBeenCalledWith(
      { type: "admin", id: adminId },
      deliveryRequestId,
      "n_TASK001",
      { work_minutes: 60, rate_type: "weekend", note: "Saturday hotfix", expected_lock_version: 1 },
      expect.any(String),
    );
    const body = await response.json<{ data: Record<string, unknown> }>();
    expect(body.data).toEqual({
      account: {
        organization_id: organizationId,
        balance_points: 1_710,
        lock_version: 2,
        updated_at: "2026-11-03T08:00:00.000Z",
      },
      deduction: {
        id: deductionEntry.id,
        delivery_request_id: deliveryRequestId,
        node_ref: "n_TASK001",
        work_minutes: 60,
        rate_type: "weekend",
        multiplier_bp: 15_000,
        points: -90,
        note: "Saturday hotfix",
        created_at: "2026-11-03T08:00:00.000Z",
        actor_admin_user_id: adminId,
      },
      node: {
        node_ref: "n_TASK001",
        estimated_minutes: 300,
        deducted_minutes: 60,
        remaining_minutes: 240,
      },
    });
  });

  it("rejects client-supplied multipliers and unknown rate types", async () => {
    const { app, services } = fixture();
    const path = `/api/v1/admin/delivery-requests/${deliveryRequestId}/task-graph/nodes/n_TASK001/deductions`;
    for (const body of [
      { work_minutes: 60, rate_type: "weekend", multiplier_bp: 10_000, expected_lock_version: 0 },
      { work_minutes: 60, rate_type: "holiday", expected_lock_version: 0 },
      { work_minutes: 0, rate_type: "workday", expected_lock_version: 0 },
    ]) {
      const response = await app.request(path, {
        method: "POST",
        headers: { "X-Admin-ID": adminId, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
    }
    expect(services.servicePoints.deduct).not.toHaveBeenCalled();
  });

  it("does not expose admin write routes to Hub Users", async () => {
    const { app, services } = fixture();

    const response = await app.request(
      `/api/v1/admin/organizations/${organizationId}/service-point-entries`,
      {
        method: "POST",
        headers: { "X-User-ID": userId, "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "grant", points: 60, note: "x", expected_lock_version: 0 }),
      },
    );

    expect(response.status).toBe(403);
    expect(services.servicePoints.createEntry).not.toHaveBeenCalled();
  });

  it("hides the acting admin from Hub User deduction lists and forwards the boundary", async () => {
    const { app, services } = fixture();
    vi.mocked(services.servicePoints.listDeductions).mockResolvedValue({
      items: [{ entry: deductionEntry, nodeRef: "n_TASK001" }],
      nextCursor: null,
    });

    const response = await app.request(
      `/api/v1/delivery-requests/${deliveryRequestId}/deductions?organization_id=${organizationId}`,
      { headers: { "X-User-ID": userId } },
    );

    expect(response.status).toBe(200);
    expect(services.servicePoints.listDeductions).toHaveBeenCalledWith(
      { type: "user", id: userId },
      deliveryRequestId,
      undefined,
      { limit: 20, organization_id: organizationId },
      { expectedOrganizationId: organizationId },
    );
    const body = await response.json<{ data: { items: Array<Record<string, unknown>> } }>();
    expect(body.data.items[0]).not.toHaveProperty("actor_admin_user_id");
  });

  it("reports an organization without an account as an empty balance", async () => {
    const { app, services } = fixture();
    vi.mocked(services.servicePoints.getAccount).mockResolvedValue({
      organizationId,
      balancePoints: 0,
      lockVersion: 0,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });

    const response = await app.request(
      `/api/v1/organizations/${organizationId}/service-point-account`,
      { headers: { "X-User-ID": userId } },
    );

    expect(response.status).toBe(200);
    const body = await response.json<{ data: Record<string, unknown> }>();
    expect(body.data).toEqual({
      organization_id: organizationId,
      balance_points: 0,
      lock_version: 0,
      updated_at: null,
    });
  });
});
