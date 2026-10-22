/* eslint-disable @typescript-eslint/unbound-method -- repository methods are Vitest mocks */
import { describe, expect, it, vi } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { mockPort, transactionWith } from "@wayline/testing";
import type { AuditRepository } from "../audit/domain/repository";
import type { DeveloperEligibility } from "../developer-profile/domain/eligibility";
import type { OrganizationAccessPolicy } from "../organization/domain/access";
import type { TaskDiscussionRepositories } from "../shared/app/transaction";
import { taskDiscussionErrors } from "./domain/error";
import type { TaskDiscussionStore } from "./domain/store";
import { TaskDiscussionService } from "./service/task-discussion-service";

const adminId = "e2e77051-e1ae-4733-a88c-326823c576d9";
const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const developerProfileId = "efc37172-8460-4b26-821f-b712d594a387";
const deliveryRequestId = "a4f5a41a-9fd9-407a-bfc6-b6eaf2b9d17f";
const taskNodeId = "97ec17e5-71b9-49c6-82ce-9cdacfa9e20f";
const organizationId = "fb0a0ddb-5c65-43ad-8ea5-c9beeeae23ce";
const fixedNow = new Date("2026-10-22T08:00:00.000Z");

describe("task discussion service", () => {
  it("creates execution comments as an admin on behalf of a developer profile", async () => {
    const { audits, developerEligibility, discussions, service } = fixture();

    const result = await service.createComment(
      { type: ActorType.AdminUser, id: adminId },
      deliveryRequestId,
      "n_TASK001",
      { developer_profile_id: developerProfileId, content: "Implemented by Alex" },
      "request-1",
    );

    expect(developerEligibility.allAssignable).toHaveBeenCalledWith([developerProfileId]);
    expect(discussions.createComment).toHaveBeenCalledWith(
      expect.objectContaining({
        taskNodeId,
        developerProfileId,
        content: "Implemented by Alex",
      }),
    );
    expect(result.comment).toMatchObject({ developerProfileId });
    expect(vi.mocked(audits.append).mock.calls[0]?.[0]).toMatchObject({
      actorType: ActorType.AdminUser,
      actorId: adminId,
      changes: { developer_profile_id: developerProfileId },
    });
  });

  it("rejects Hub User comment creation", async () => {
    const { service } = fixture();

    await expect(
      service.createComment(
        { type: ActorType.HubUser, id: userId },
        deliveryRequestId,
        "n_TASK001",
        { developer_profile_id: developerProfileId, content: "Not allowed" },
        "request-2",
      ),
    ).rejects.toBe(taskDiscussionErrors.forbidden);
  });

  it("rejects a missing or deleted developer profile", async () => {
    const { developerEligibility, service } = fixture();
    vi.mocked(developerEligibility.allAssignable).mockResolvedValue(false);

    await expect(
      service.createComment(
        { type: ActorType.AdminUser, id: adminId },
        deliveryRequestId,
        "n_TASK001",
        { developer_profile_id: developerProfileId, content: "Unknown author" },
        "request-3",
      ),
    ).rejects.toBe(taskDiscussionErrors.invalidInput);
  });
});

function fixture() {
  const organizationAccess = mockPort<OrganizationAccessPolicy>();
  vi.mocked(organizationAccess.hasMembership).mockResolvedValue(true);
  const developerEligibility = mockPort<DeveloperEligibility>();
  vi.mocked(developerEligibility.allAssignable).mockResolvedValue(true);
  const discussions = mockPort<TaskDiscussionStore>();
  vi.mocked(discussions.findNode).mockResolvedValue({ taskNodeId, organizationId });
  vi.mocked(discussions.lockNode).mockResolvedValue({ taskNodeId, organizationId });
  const audits = mockPort<AuditRepository>();
  const repositories = {
    organizationAccess,
    developerEligibility,
    taskDiscussions: discussions,
    audits,
  };
  const transaction = transactionWith<TaskDiscussionRepositories>(repositories);
  return {
    audits,
    developerEligibility,
    discussions,
    service: new TaskDiscussionService(transaction, () => fixedNow),
  };
}
