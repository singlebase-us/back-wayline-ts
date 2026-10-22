import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import { jsonResponse, successBody, successSchema } from "@wayline/platform/http/contract";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import { graphDocumentSchema, graphPathSchema } from "../app/dto";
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
      summary: "后台读取任务图",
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
  return router;
}
