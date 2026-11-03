import { ActorType, type ActorContext } from "@wayline/common/identity";
import type { DeliveryRequestContextTransaction } from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import { deliveryRequestErrors as errors } from "../domain/error";

export class DeliveryRequestContextQuery {
  constructor(private readonly transaction: DeliveryRequestContextTransaction) {}

  /**
   * 需求按 UUID 定位，所属 Organization 从需求本身推出。Hub User 必须是成员并返回其角色；
   * Admin 不属于任何组织，角色为 null。
   */
  async get(actor: ActorContext | null, deliveryRequestId: string) {
    if (!actor || !isUuid(actor.id)) throw errors.authenticationRequired;
    if (!isUuid(deliveryRequestId)) throw errors.invalidInput;
    return this.transaction.run(async ({ organizations, deliveryRequests, workflow }) => {
      const request = await deliveryRequests.findDeliveryRequest(deliveryRequestId);
      if (!request) throw errors.notFound;
      const organization = await organizations.findById(request.organizationId);
      if (!organization) throw errors.notFound;
      const membership =
        actor.type === ActorType.HubUser
          ? await organizations.findMembership(request.organizationId, actor.id)
          : null;
      if (actor.type === ActorType.HubUser && !membership) throw errors.notFound;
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
        currentUserRole: membership?.role ?? null,
        request,
        current,
        published,
        openChange: await workflow.findOpenChange(deliveryRequestId),
      };
    });
  }
}
