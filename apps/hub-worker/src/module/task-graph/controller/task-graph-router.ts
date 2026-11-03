import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import { jsonResponse, successBody, successSchema } from "@wayline/platform/http/contract";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import { graphDocumentSchema, graphPathSchema } from "../app/dto";
import { organizationBoundaryQuerySchema } from "../../delivery-request/app/dto";
import { taskGraphErrors } from "../domain/error";
import type { TaskGraphService } from "../service/task-graph-service";

const graphSuccess = successSchema("TaskGraphSuccess", graphDocumentSchema);
const commonErrors = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("资源不存在", errorResponseSchema),
  409: jsonResponse("资源冲突", errorResponseSchema),
} as const;

export function createTaskGraphRouter(service: TaskGraphService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw taskGraphErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/delivery-requests/{id}/task-graph",
      summary: "读取任务图",
      tags: ["任务图"],
      security: [{ BearerAuth: [] }],
      request: { params: graphPathSchema, query: organizationBoundaryQuerySchema },
      responses: { 200: jsonResponse("任务图", graphSuccess), ...commonErrors },
    }),
    async (c) => {
      const graph = await service.getGraph(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        c.req.valid("param").id,
        boundary(c.req.valid("query").organization_id),
      );
      return c.json(successBody(graph), 200);
    },
  );

  return router;
}

function boundary(organizationId: string | undefined) {
  return organizationId ? { expectedOrganizationId: organizationId } : {};
}
