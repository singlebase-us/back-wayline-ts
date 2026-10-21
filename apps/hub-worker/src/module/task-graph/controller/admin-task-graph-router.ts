import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import {
  graphDocumentSchema,
  graphPathSchema,
  executionPathSchema,
  executionPatchSchema,
} from "../app/dto";
import { taskGraphErrors } from "../domain/error";
import type { TaskGraphService } from "../service/task-graph-service";
export function createAdminTaskGraphRouter(service: TaskGraphService) {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw taskGraphErrors.invalidInput;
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
      path: "/api/v1/admin/delivery-requests/{id}/task-graph",
      tags: ["后台任务图"],
      security: [{ BearerAuth: [] }],
      request: { params: graphPathSchema },
      responses: {
        200: jsonResponse("任务图", successSchema("AdminTaskGraphSuccess", graphDocumentSchema)),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        successBody(
          await service.getGraph(
            actorFromRequest(c.req.raw, ActorType.AdminUser),
            c.req.valid("param").id,
          ),
        ),
        200,
      ),
  );
  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/delivery-requests/{id}/task-nodes/{nodeRef}/execution",
      tags: ["后台任务图"],
      security: [{ BearerAuth: [] }],
      request: {
        params: executionPathSchema,
        body: jsonBody(executionPatchSchema, "开发执行字段"),
      },
      responses: {
        200: jsonResponse(
          "已更新",
          successSchema("TaskExecutionSuccess", z.object({ node_ref: z.string() })),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const params = c.req.valid("param");
      return c.json(
        successBody(
          await service.updateExecution(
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
