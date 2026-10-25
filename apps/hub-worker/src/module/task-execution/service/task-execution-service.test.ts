import { describe, expect, it, vi } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { TaskExecutionService } from "./task-execution-service";
import type { TaskExecutionRepositories } from "../../shared/app/transaction";
import type { VersionPayload } from "../../delivery-request/domain/version-payload";
import type { DeliveryRequestVersion } from "../../delivery-request/domain/workflow";

const id = "10000000-0000-4000-8000-000000000001";
const organizationId = "30000000-0000-4000-8000-000000000001";
const currentVersionId = "20000000-0000-4000-8000-000000000001";
const olderVersionId = "20000000-0000-4000-8000-000000000002";
const actor = { type: ActorType.HubUser, id };

const payload: VersionPayload = {
  schema_version: "task-graph-version/v1",
  graph: {
    nodes: [
      {
        ref: "n_TASK001",
        type: "task",
        attributes: {
          title: "Implement login",
          description: "Validate credentials",
          estimated_minutes: 60,
          estimate_source: "manual",
        },
      },
      { ref: "n_SUMMARY", type: "summary", attributes: { title: "Delivery" } },
    ],
    edges: [],
  },
};
const payloadFor = (versionId: string): DeliveryRequestVersion => ({
  id: versionId,
  deliveryRequestId: id,
  versionPayload: payload,
  contentHash: "ab".repeat(32),
  name: null,
  description: null,
  isAutosaved: false,
  sourceAgentAnalysisId: null,
  createdByType: "user",
  createdById: id,
  createdAt: new Date("2026-10-25T00:00:00Z"),
});

function fixture(knownVersions = new Set([currentVersionId, olderVersionId])) {
  const at = new Date("2026-10-25T00:00:00Z");
  const repos = {
    deliveryRequests: {
      findDeliveryRequest: vi.fn().mockResolvedValue({
        id,
        organizationId,
        taskGroupId: currentVersionId,
        title: "T",
        description: "",
        status: "planning" as const,
        currentVersionId,
        publishedVersionId: olderVersionId,
        lockVersion: 0,
        userId: id,
        isDeleted: false,
        createdAt: at,
        updatedAt: at,
      }),
    },
    organizationAccess: {
      exists: vi.fn().mockResolvedValue(true),
      hasMembership: vi.fn().mockResolvedValue(true),
    },
    workflow: {
      findVersion: vi.fn(async (_requestId: string, versionId: string) =>
        knownVersions.has(versionId) ? payloadFor(versionId) : null,
      ),
    },
    taskExecutions: { list: vi.fn().mockResolvedValue([]) },
  };
  const service = new TaskExecutionService({
    run: async <T>(operation: (repositories: TaskExecutionRepositories) => Promise<T>) =>
      operation(repos as unknown as TaskExecutionRepositories),
  });
  return { service, repos };
}

describe("task execution document projection", () => {
  it("projects the current version node refs by default", async () => {
    const { service, repos } = fixture();
    await service.get(actor, id);
    expect(repos.workflow.findVersion).toHaveBeenCalledWith(id, currentVersionId);
    expect(repos.taskExecutions.list).toHaveBeenCalledWith(id, ["n_TASK001", "n_SUMMARY"]);
  });
  it("projects an explicitly requested version", async () => {
    const { service, repos } = fixture();
    await service.get(actor, id, {}, olderVersionId);
    expect(repos.workflow.findVersion).toHaveBeenCalledWith(id, olderVersionId);
    expect(repos.taskExecutions.list).toHaveBeenCalled();
  });
  it("rejects malformed version ids before opening a transaction", async () => {
    const { service, repos } = fixture();
    await expect(service.get(actor, id, {}, "not-a-uuid")).rejects.toMatchObject({ status: 400 });
    expect(repos.workflow.findVersion).not.toHaveBeenCalled();
  });
  it("returns not found for versions that do not belong to the request", async () => {
    const { service } = fixture(new Set([currentVersionId]));
    await expect(service.get(actor, id, {}, olderVersionId)).rejects.toMatchObject({
      status: 404,
    });
  });
});
