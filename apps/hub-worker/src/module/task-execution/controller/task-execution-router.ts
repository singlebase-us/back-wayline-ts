import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import { jsonResponse, successBody, successSchema } from "@wayline/platform/http/contract";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import {
  executionDocumentSchema,
  executionGraphPathSchema,
  userExecutionGraphQuerySchema,
} from "../app/dto";
import { taskExecutionErrors } from "../domain/error";
import type { TaskExecutionService } from "../service/task-execution-service";

export function createTaskExecutionRouter(service: TaskExecutionService) {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw taskExecutionErrors.invalidInput;
    },
  });
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/delivery-requests/{id}/task-execution",
      summary: "读取任务执行态",
      tags: ["任务执行"],
      security: [{ BearerAuth: [] }],
      request: { params: executionGraphPathSchema, query: userExecutionGraphQuerySchema },
      responses: {
        200: jsonResponse(
          "任务执行态",
          successSchema("TaskExecutionDocumentSuccess", executionDocumentSchema),
        ),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        404: jsonResponse("资源不存在", errorResponseSchema),
      },
    }),
    async (c) =>
      c.json(
        successBody(
          await service.get(
            actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
            c.req.valid("param").id,
            boundary(c.req.valid("query").organization_id),
            c.req.valid("query").version_id,
          ),
        ),
        200,
      ),
  );
  return router;
}

function boundary(organizationId: string | undefined) {
  return organizationId ? { expectedOrganizationId: organizationId } : {};
}
