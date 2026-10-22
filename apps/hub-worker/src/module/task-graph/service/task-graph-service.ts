import { type ActorContext, ActorType } from "@wayline/common/identity";
import type { TaskGraphTransaction } from "../../shared/app/transaction";
import type { OrganizationBoundary } from "../../shared/app/context";
import { isUuid } from "../../shared/domain/validation";
import { taskGraphErrors as errors } from "../domain/error";
import type { GraphDocument } from "../app/dto";
import type { DeliveryRequestVersion } from "../../delivery-request/domain/workflow";
export class TaskGraphService {
  constructor(private readonly transaction: TaskGraphTransaction) {}
  async getGraph(
    actor: ActorContext | null,
    id: string,
    boundary: OrganizationBoundary = {},
  ): Promise<GraphDocument> {
    if (!actor || !isUuid(actor.id)) throw errors.authenticationRequired;
    if (
      !isUuid(id) ||
      (boundary.expectedOrganizationId && !isUuid(boundary.expectedOrganizationId))
    )
      throw errors.invalidInput;
    return this.transaction.run(async (repos) => {
      const request = await repos.deliveryRequests.findDeliveryRequest(id);
      if (
        !request ||
        (boundary.expectedOrganizationId &&
          request.organizationId !== boundary.expectedOrganizationId) ||
        !(await repos.organizationAccess.exists(request.organizationId))
      )
        throw errors.notFound;
      if (
        actor.type === ActorType.HubUser &&
        !(await repos.organizationAccess.hasMembership(request.organizationId, actor.id))
      )
        throw errors.notFound;
      const version = await repos.workflow.findVersion(id, request.publishedVersionId);
      if (!version) throw errors.notFound;
      const counts = await repos.taskExecutions.commentCounts(
        id,
        version.versionPayload.graph.nodes.map((node) => node.ref),
      );
      return presentGraph(request.id, version, counts);
    });
  }
}
function presentGraph(
  graphId: string,
  version: DeliveryRequestVersion,
  commentCounts: Map<string, number>,
): GraphDocument {
  return {
    schema_version: "graph-document/v3",
    graph_type: "task-graph/v1",
    graph_id: graphId,
    published_version_id: version.id,
    nodes: version.versionPayload.graph.nodes.map((node) => ({
      ...node,
      metadata: { comment_count: commentCounts.get(node.ref) ?? 0 },
    })),
    edges: version.versionPayload.graph.edges.map((edge) => ({
      ...edge,
      attributes: {},
    })),
  };
}
