import { z } from "@hono/zod-openapi";
import { deliveryRequestSchema } from "../app/dto";
import {
  changeSchema,
  presentChange,
  presentVersion,
  versionSchema,
} from "../app/workflow-presentation";
import type { DeliveryRequestContextQuery } from "../service/delivery-request-context-query";
import { presentDeliveryRequest } from "./delivery-request-http";

type ContextResult = Awaited<ReturnType<DeliveryRequestContextQuery["get"]>>;

/** User 与 Admin 共用的分析上下文字段；两者只在 organization 的表示上不同。 */
export function contextSchema<T extends z.ZodType>(organization: T, id: string) {
  return z
    .object({
      organization,
      delivery_request: deliveryRequestSchema,
      current_version: versionSchema,
      published_version: versionSchema.nullable(),
      open_change: changeSchema.nullable(),
      supported_schemas: z.object({
        task_graph_version: z.literal("task-graph-version/v1"),
        graph_document: z.literal("graph-document/v3"),
      }),
    })
    .meta({ id });
}

export function presentContext<T>(result: ContextResult, organization: T) {
  return {
    organization,
    delivery_request: presentDeliveryRequest(result.request),
    current_version: presentVersion(result.current),
    published_version: result.published ? presentVersion(result.published) : null,
    open_change: result.openChange ? presentChange(result.openChange) : null,
    supported_schemas: {
      task_graph_version: "task-graph-version/v1" as const,
      graph_document: "graph-document/v3" as const,
    },
  };
}
