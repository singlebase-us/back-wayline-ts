import { ActorType, type ActorContext } from "@wayline/common/identity";
import type { DeliveryRequestContextTransaction } from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import { deliveryRequestErrors as errors } from "../domain/error";

export class DeliveryRequestContextQuery {
  constructor(private readonly transaction: DeliveryRequestContextTransaction) {}

  /** 需求按 UUID 定位，所属 Organization 与当前用户角色都从需求本身推出。 */
  async get(actor: ActorContext | null, deliveryRequestId: string) {
    if (!actor || !isUuid(actor.id)) throw errors.authenticationRequired;
    if (actor.type !== ActorType.HubUser) throw errors.forbidden;
    if (!isUuid(deliveryRequestId)) throw errors.invalidInput;
    return this.transaction.run(async ({ organizations, deliveryRequests, workflow }) => {
      const request = await deliveryRequests.findDeliveryRequest(deliveryRequestId);
      if (!request) throw errors.notFound;
      const organization = await organizations.findById(request.organizationId);
      const membership = await organizations.findMembership(request.organizationId, actor.id);
      if (!organization || !membership) throw errors.notFound;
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
