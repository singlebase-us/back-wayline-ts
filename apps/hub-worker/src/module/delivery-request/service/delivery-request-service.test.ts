/* eslint-disable @typescript-eslint/unbound-method -- repository methods are Vitest mocks */
import { ActorType } from "@wayline/common/identity";
import { mockPort, transactionWith } from "@wayline/testing";
import { describe, expect, it, vi } from "vitest";
import type { AuditRepository } from "../../audit/domain/repository";
import type { OrganizationAccessPolicy } from "../../organization/domain/access";
import type { DeliveryRequestRepositories } from "../../shared/app/transaction";
import type { DeliveryRequest } from "../domain/delivery-request";
import type { DeliveryRequestRepository } from "../domain/repository";
import type { WorkflowStore } from "../domain/workflow-store";
import { DeliveryRequestService } from "./delivery-request-service";

const userId = "10000000-0000-4000-8000-000000000001";
const requestId = "20000000-0000-4000-8000-000000000001";
const organizationId = "30000000-0000-4000-8000-000000000001";
const otherOrganizationId = "40000000-0000-4000-8000-000000000001";
const now = new Date("2026-10-23T08:00:00.000Z");

describe("DeliveryRequestService.updateContent", () => {
  it("allows an organization member to update content with optimistic locking", async () => {
    const { service, repositories, request } = fixture();
    const updated = {
      ...request,
      title: "Renamed",
      description: "Updated requirement",
      lockVersion: 4,
      updatedAt: now,
    };
    vi.mocked(repositories.organizationAccess.hasMembership).mockResolvedValue(true);
    vi.mocked(repositories.deliveryRequests.lockDeliveryRequest).mockResolvedValue(request);
    vi.mocked(repositories.deliveryRequests.updateDeliveryRequestContent).mockResolvedValue(
      updated,
    );

    await expect(
      service.updateContent(
        { type: ActorType.HubUser, id: userId },
        requestId,
        {
          title: "Renamed",
          description: "Updated requirement",
          expected_lock_version: 3,
        },
        "request-id",
        { expectedOrganizationId: organizationId },
      ),
    ).resolves.toEqual(updated);

    expect(repositories.organizationAccess.hasMembership).toHaveBeenCalledWith(
      organizationId,
      userId,
    );
    expect(repositories.deliveryRequests.updateDeliveryRequestContent).toHaveBeenCalledWith(
      requestId,
      { title: "Renamed", description: "Updated requirement" },
      now,
    );
    expect(repositories.audits.append).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: ActorType.HubUser,
        actorId: userId,
        action: "delivery_request.content_updated",
        organizationId,
      }),
    );
  });

  it("hides a Delivery Request outside the Agent Organization boundary", async () => {
    const { service, repositories, request } = fixture();
    vi.mocked(repositories.deliveryRequests.lockDeliveryRequest).mockResolvedValue(request);

    await expect(
      service.updateContent(
        { type: ActorType.HubUser, id: userId },
        requestId,
        { title: "Wrong organization", expected_lock_version: 3 },
        "request-id",
        { expectedOrganizationId: otherOrganizationId },
      ),
    ).rejects.toMatchObject({ status: 404 });

    expect(repositories.organizationAccess.hasMembership).not.toHaveBeenCalled();
    expect(repositories.deliveryRequests.updateDeliveryRequestContent).not.toHaveBeenCalled();
    expect(repositories.audits.append).not.toHaveBeenCalled();
  });
});

function fixture(): {
  service: DeliveryRequestService;
  repositories: DeliveryRequestRepositories;
  request: DeliveryRequest;
} {
  const repositories: DeliveryRequestRepositories = {
    organizationAccess: mockPort<OrganizationAccessPolicy>(),
    deliveryRequests: mockPort<DeliveryRequestRepository>(),
    workflow: mockPort<WorkflowStore>(),
    audits: mockPort<AuditRepository>(),
  };
  const request: DeliveryRequest = {
    id: requestId,
    organizationId,
    taskGroupId: "50000000-0000-4000-8000-000000000001",
    title: "Original",
    description: "Original requirement",
    status: "planning",
    currentVersionId: "60000000-0000-4000-8000-000000000001",
    publishedVersionId: "60000000-0000-4000-8000-000000000001",
    lockVersion: 3,
    userId,
    isDeleted: false,
    createdAt: new Date("2026-10-20T08:00:00.000Z"),
    updatedAt: new Date("2026-10-20T08:00:00.000Z"),
  };
  return {
    repositories,
    request,
    service: new DeliveryRequestService(transactionWith(repositories), () => now),
  };
}
