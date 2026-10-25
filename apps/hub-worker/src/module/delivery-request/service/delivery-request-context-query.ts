import { ActorType, type ActorContext } from "@wayline/common/identity";
import type { DeliveryRequestContextTransaction } from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import { deliveryRequestErrors as errors } from "../domain/error";

export class DeliveryRequestContextQuery {
  constructor(private readonly transaction: DeliveryRequestContextTransaction) {}

  async get(actor: ActorContext | null, organizationId: string, deliveryRequestId: string) {
    if (!actor || !isUuid(actor.id)) throw errors.authenticationRequired;
    if (actor.type !== ActorType.HubUser) throw errors.forbidden;
    if (!isUuid(organizationId) || !isUuid(deliveryRequestId)) throw errors.invalidInput;
    return this.transaction.run(async ({ organizations, deliveryRequests, workflow }) => {
      const organization = await organizations.findById(organizationId);
      const membership = await organizations.findMembership(organizationId, actor.id);
      if (!organization || !membership) throw errors.notFound;
      const request = await deliveryRequests.findDeliveryRequest(deliveryRequestId);
      if (!request || request.organizationId !== organizationId) throw errors.notFound;
      const current = await workflow.findVersion(deliveryRequestId, request.currentVersionId);
      if (!current) throw errors.notFound;
      const published =
        request.publishedVersionId === request.currentVersionId
          ? null
          : await workflow.findVersion(deliveryRequestId, request.publishedVersionId);
      if (request.publishedVersionId !== request.currentVersionId && !published)
        throw errors.notFound;
      return {
        organization,
        currentUserRole: membership.role,
        request,
        current,
        published,
        openChange: await workflow.findOpenChange(deliveryRequestId),
      };
    });
  }
}
