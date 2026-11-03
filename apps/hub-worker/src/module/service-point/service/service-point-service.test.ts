/* eslint-disable @typescript-eslint/unbound-method -- repository methods are Vitest mocks */
import { describe, expect, it, vi } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { mockPort, transactionWith } from "@wayline/testing";
import type { AuditRepository } from "../../audit/domain/repository";
import type { DeliveryRequest } from "../../delivery-request/domain/delivery-request";
import type { DeliveryRequestRepository } from "../../delivery-request/domain/repository";
import type { DeliveryRequestVersion } from "../../delivery-request/domain/workflow";
import type { WorkflowStore } from "../../delivery-request/domain/workflow-store";
import type { OrganizationAccessPolicy } from "../../organization/domain/access";
import type { ServicePointRepositories } from "../../shared/app/transaction";
import { servicePointErrors as errors } from "../domain/error";
import type { ServicePointAccount, ServicePointLedgerEntry } from "../domain/service-point";
import type { ServicePointStore } from "../domain/store";
import { ServicePointService } from "./service-point-service";

const admin = { type: ActorType.AdminUser, id: "e2e77051-e1ae-4733-a88c-326823c576d9" };
const user = { type: ActorType.HubUser, id: "9f723f10-b43b-4a79-9a22-97c1de38cf27" };
const organizationId = "fb0a0ddb-5c65-43ad-8ea5-c9beeeae23ce";
const deliveryRequestId = "a4f5a41a-9fd9-407a-bfc6-b6eaf2b9d17f";
const publishedVersionId = "5d1c7a2e-8b3f-4c6d-9e0a-1b2c3d4e5f60";
const taskNodeId = "97ec17e5-71b9-49c6-82ce-9cdacfa9e20f";
const fixedNow = new Date("2026-11-03T08:00:00.000Z");

describe("service point service", () => {
  it("deducts against the published estimate and snapshots the multiplier", async () => {
    const { audits, servicePoints, service } = fixture({ balancePoints: 200, deducted: 120 });

    const result = await service.deduct(
      admin,
      deliveryRequestId,
      "n_TASK001",
      { work_minutes: 60, rate_type: "weekend", note: "Saturday hotfix", expected_lock_version: 3 },
      "request-1",
    );

    expect(servicePoints.appendEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        kind: "task_deduction",
        points: -90,
        deliveryRequestId,
        taskNodeId,
        workMinutes: 60,
        rateType: "weekend",
        multiplierBp: 15_000,
        actorAdminUserId: admin.id,
      }),
    );
    expect(servicePoints.updateAccount).toHaveBeenCalledWith(
      expect.objectContaining({ balancePoints: 110, lockVersion: 4, updatedAt: fixedNow }),
    );
    expect(result.node).toEqual({
      nodeRef: "n_TASK001",
      estimatedMinutes: 300,
      deductedMinutes: 180,
      remainingMinutes: 120,
    });
    expect(vi.mocked(audits.append).mock.calls[0]?.[0]).toMatchObject({
      action: "service_point.task_deducted",
      resourceType: "service_point_ledger_entry",
      changes: {
        published_version_id: publishedVersionId,
        estimated_minutes: 300,
        balance_after: 110,
      },
    });
  });

  it("rejects a stale lock version before touching the ledger", async () => {
    const { servicePoints, service } = fixture({ balancePoints: 200 });

    await expect(
      service.deduct(admin, deliveryRequestId, "n_TASK001", deduction(2), "request-2"),
    ).rejects.toBe(errors.conflict);
    expect(servicePoints.appendEntry).not.toHaveBeenCalled();
  });

  it("rejects deductions beyond the task quota or the balance", async () => {
    const quota = fixture({ balancePoints: 1_000, deducted: 250 });
    await expect(
      quota.service.deduct(admin, deliveryRequestId, "n_TASK001", deduction(3), "request-3"),
    ).rejects.toMatchObject({
      code: 423007,
      details: {
        estimated_minutes: 300,
        deducted_minutes: 250,
        remaining_minutes: 50,
        work_minutes: 60,
      },
    });

    const balance = fixture({ balancePoints: 59 });
    await expect(
      balance.service.deduct(admin, deliveryRequestId, "n_TASK001", deduction(3), "request-4"),
    ).rejects.toMatchObject({
      code: 423006,
      details: { required_points: 60, balance_points: 59 },
    });
  });

  it("rejects summary nodes, unestimated nodes and nodes outside the published version", async () => {
    for (const nodeRef of ["n_SUMMARY", "n_NOEST01", "n_REMOVED"]) {
      const { servicePoints, service } = fixture({ balancePoints: 1_000 });
      await expect(
        service.deduct(admin, deliveryRequestId, nodeRef, deduction(3), "request-5"),
      ).rejects.toBe(errors.nodeNotDeductible);
      expect(servicePoints.lockAccount).not.toHaveBeenCalled();
    }
  });

  it("returns not found for node refs that never existed in the request", async () => {
    const { servicePoints, service } = fixture({ balancePoints: 1_000 });
    vi.mocked(servicePoints.findNodeIdentity).mockResolvedValue(null);

    await expect(
      service.deduct(admin, deliveryRequestId, "n_UNKNOWN", deduction(3), "request-6"),
    ).rejects.toBe(errors.notFound);
  });

  it("only lets admins write", async () => {
    const { service } = fixture({ balancePoints: 1_000 });

    await expect(
      service.deduct(user, deliveryRequestId, "n_TASK001", deduction(3), "request-7"),
    ).rejects.toBe(errors.forbidden);
    await expect(
      service.createEntry(
        user,
        organizationId,
        { kind: "grant", points: 60, note: "Top up", expected_lock_version: 0 },
        "request-8",
      ),
    ).rejects.toBe(errors.forbidden);
  });

  it("grants points without task fields and creates the account lazily", async () => {
    const { servicePoints, service } = fixture({ balancePoints: 0, lockVersion: 0 });

    const result = await service.createEntry(
      admin,
      organizationId,
      { kind: "grant", points: 1_800, note: "Week of 2026-11-02", expected_lock_version: 0 },
      "request-9",
    );

    expect(servicePoints.lockAccount).toHaveBeenCalledWith(organizationId, fixedNow);
    expect(result.account).toMatchObject({ balancePoints: 1_800, lockVersion: 1 });
    expect(result.entry.entry).toMatchObject({
      kind: "grant",
      points: 1_800,
      deliveryRequestId: null,
      taskNodeId: null,
      note: "Week of 2026-11-02",
    });
  });

  it("hides organizations from Hub Users without membership", async () => {
    const { organizationAccess, service } = fixture({ balancePoints: 0 });
    vi.mocked(organizationAccess.hasMembership).mockResolvedValue(false);

    await expect(service.getAccount(user, organizationId)).rejects.toBe(errors.notFound);
    await expect(service.getUsage(user, deliveryRequestId)).rejects.toBe(errors.notFound);
  });

  it("hides request deductions from Hub Users outside the request's organization", async () => {
    const { organizationAccess, service } = fixture({ balancePoints: 0 });
    vi.mocked(organizationAccess.hasMembership).mockResolvedValue(false);

    await expect(
      service.listDeductions(user, deliveryRequestId, undefined, { limit: 20 }),
    ).rejects.toBe(errors.notFound);
    expect(organizationAccess.hasMembership).toHaveBeenCalledWith(organizationId, user.id);
  });

  it("lists node deductions by stable identity, newest first", async () => {
    const { servicePoints, service } = fixture({ balancePoints: 0 });
    vi.mocked(servicePoints.listEntries).mockResolvedValue([
      { entry: ledgerEntry("33851ab2-5a7c-4b6e-9f9a-0d9b6bbcf002"), nodeRef: "n_TASK001" },
    ]);

    const page = await service.listDeductions(user, deliveryRequestId, "n_TASK001", {
      limit: 20,
    });

    expect(servicePoints.listEntries).toHaveBeenCalledWith({
      taskNodeId,
      kind: "task_deduction",
      limit: 21,
    });
    expect(page.items).toHaveLength(1);
  });

  it("summarizes usage for published task nodes and keeps removed-node history in totals", async () => {
    const { servicePoints, service } = fixture({ balancePoints: 500 });
    vi.mocked(servicePoints.sumDeductionsByNode).mockResolvedValue(
      new Map([
        ["n_TASK001", { minutes: 320, points: 350 }],
        ["n_REMOVED", { minutes: 30, points: 30 }],
      ]),
    );

    const usage = await service.getUsage(user, deliveryRequestId);

    expect(usage.nodes).toEqual([
      {
        nodeRef: "n_TASK001",
        estimatedMinutes: 300,
        deductedMinutes: 320,
        remainingMinutes: 0,
        deductedPoints: 350,
        deductible: false,
        notDeductibleReason: "quota_exhausted",
      },
      {
        nodeRef: "n_NOEST01",
        estimatedMinutes: null,
        deductedMinutes: 0,
        remainingMinutes: null,
        deductedPoints: 0,
        deductible: false,
        notDeductibleReason: "no_estimate",
      },
    ]);
    expect(usage.totals).toEqual({
      estimatedMinutes: 300,
      deductedMinutes: 350,
      deductedPoints: 380,
    });
    expect(usage.account.balancePoints).toBe(500);
  });
});

function deduction(expectedLockVersion: number) {
  return {
    work_minutes: 60,
    rate_type: "workday" as const,
    expected_lock_version: expectedLockVersion,
  };
}

function ledgerEntry(id: string): ServicePointLedgerEntry {
  return {
    id,
    organizationId,
    kind: "task_deduction",
    points: -60,
    deliveryRequestId,
    taskNodeId,
    workMinutes: 60,
    rateType: "workday",
    multiplierBp: 10_000,
    note: "",
    actorAdminUserId: admin.id,
    createdAt: fixedNow,
  };
}

function fixture(state: { balancePoints: number; lockVersion?: number; deducted?: number }) {
  const account: ServicePointAccount = {
    organizationId,
    balancePoints: state.balancePoints,
    lockVersion: state.lockVersion ?? 3,
    createdAt: fixedNow,
    updatedAt: fixedNow,
  };
  const organizationAccess = mockPort<OrganizationAccessPolicy>();
  vi.mocked(organizationAccess.exists).mockResolvedValue(true);
  vi.mocked(organizationAccess.hasMembership).mockResolvedValue(true);
  const deliveryRequests = mockPort<DeliveryRequestRepository>();
  vi.mocked(deliveryRequests.findDeliveryRequest).mockResolvedValue({
    id: deliveryRequestId,
    organizationId,
    publishedVersionId,
  } as DeliveryRequest);
  const workflow = mockPort<WorkflowStore>();
  vi.mocked(workflow.findVersion).mockResolvedValue(publishedVersion());
  const servicePoints = mockPort<ServicePointStore>();
  vi.mocked(servicePoints.findAccount).mockResolvedValue(account);
  vi.mocked(servicePoints.lockAccount).mockResolvedValue(account);
  vi.mocked(servicePoints.findNodeIdentity).mockImplementation(async (_, nodeRef) => ({
    id: taskNodeId,
    nodeRef,
  }));
  vi.mocked(servicePoints.sumDeductedMinutes).mockResolvedValue(state.deducted ?? 0);
  vi.mocked(servicePoints.listEntries).mockResolvedValue([]);
  const audits = mockPort<AuditRepository>();
  const transaction = transactionWith<ServicePointRepositories>({
    organizationAccess,
    deliveryRequests,
    workflow,
    servicePoints,
    audits,
  });
  return {
    audits,
    organizationAccess,
    servicePoints,
    service: new ServicePointService(transaction, () => fixedNow),
  };
}

function publishedVersion(): DeliveryRequestVersion {
  return {
    id: publishedVersionId,
    deliveryRequestId,
    versionPayload: {
      schema_version: "task-graph-version/v1",
      graph: {
        nodes: [
          {
            ref: "n_TASK001",
            type: "task",
            attributes: {
              title: "Implement",
              description: "Implement",
              estimated_minutes: 300,
              estimate_source: "manual",
            },
          },
          {
            ref: "n_NOEST01",
            type: "task",
            attributes: {
              title: "Unknown",
              description: "Unknown",
              estimated_minutes: null,
              estimate_source: null,
            },
          },
          { ref: "n_SUMMARY", type: "summary", attributes: { title: "Done" } },
        ],
        edges: [],
      },
    },
  } as unknown as DeliveryRequestVersion;
}
