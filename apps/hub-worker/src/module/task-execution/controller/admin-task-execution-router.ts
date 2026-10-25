import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import {
  executionDocumentSchema,
  executionGraphPathSchema,
  executionGraphQuerySchema,
  executionNodeSchema,
  executionPatchSchema,
  executionPathSchema,
} from "../app/dto";
import { taskExecutionErrors } from "../domain/error";
import type { TaskExecutionService } from "../service/task-execution-service";

export function createAdminTaskExecutionRouter(service: TaskExecutionService) {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw taskExecutionErrors.invalidInput;
    },
  });
  const errors = {
    400: jsonResponse("Invalid input", errorResponseSchema),
    401: jsonResponse("Unauthenticated", errorResponseSchema),
    403: jsonResponse("Forbidden", errorResponseSchema),
    404: jsonResponse("Not found", errorResponseSchema),
    409: jsonResponse("Conflict", errorResponseSchema),
  };
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/delivery-requests/{id}/task-execution",
      summary: "后台读取任务执行态",
      tags: ["后台任务执行"],
      security: [{ BearerAuth: [] }],
      request: { params: executionGraphPathSchema, query: executionGraphQuerySchema },
      responses: {
        200: jsonResponse(
          "任务执行态",
          successSchema("AdminTaskExecutionDocumentSuccess", executionDocumentSchema),
        ),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        successBody(
          await service.get(
            actorFromRequest(c.req.raw, ActorType.AdminUser),
            c.req.valid("param").id,
            {},
            c.req.valid("query").version_id,
          ),
        ),
        200,
      ),
  );
  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/delivery-requests/{id}/task-execution/nodes/{nodeRef}",
      summary: "后台更新任务节点执行态",
      tags: ["后台任务执行"],
      security: [{ BearerAuth: [] }],
      request: {
        params: executionPathSchema,
        body: jsonBody(executionPatchSchema, "任务执行态"),
      },
      responses: {
        200: jsonResponse("已更新", successSchema("TaskExecutionNodeSuccess", executionNodeSchema)),
        ...errors,
      },
    }),
    async (c) => {
      const params = c.req.valid("param");
      return c.json(
        successBody(
          await service.update(
            actorFromRequest(c.req.raw, ActorType.AdminUser),
            params.id,
            params.nodeRef,
            c.req.valid("json"),
            c.get("requestId"),
          ),
        ),
        200,
      );
    },
  );
  return router;
}
