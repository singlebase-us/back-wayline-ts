import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { organizationAdminSchema } from "../../organization/app/dto";
import { presentOrganization } from "../../organization/controller/organization-http";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import { deliveryRequestPathSchema } from "../app/dto";
import { adminVersionSubmissionSchema } from "../app/workflow-dto";
import { presentVersion, versionSchema } from "../app/workflow-presentation";
import { deliveryRequestErrors as errors } from "../domain/error";
import type { DeliveryRequestContextQuery } from "../service/delivery-request-context-query";
import type { WorkflowService } from "../service/workflow-service";
import { contextSchema, presentContext } from "./delivery-request-context-http";

const contextResponseSchema = contextSchema(
  organizationAdminSchema,
  "AdminDeliveryRequestContextView",
);
const common = { tags: ["后台交付版本工作流"], security: [{ BearerAuth: [] }] };
const errorResponses = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("组织、交付需求或历史版本不存在", errorResponseSchema),
  409: jsonResponse("Current Version 已变化", errorResponseSchema),
} as const;

/** Admin CLI 的离线入口：一致性上下文读取与无 Lease 的版本提交 / 历史版本恢复。 */
export function createAdminOfflineWorkflowRouter(
  contextQuery: DeliveryRequestContextQuery,
  workflow: WorkflowService,
): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw errors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      ...common,
      method: "get",
      path: "/api/v1/admin/delivery-requests/{id}/context",
      operationId: "getAdminDeliveryRequestContext",
      summary: "后台获取一致的交付需求分析上下文",
      request: { params: deliveryRequestPathSchema },
      responses: {
        200: jsonResponse(
          "分析上下文",
          successSchema("AdminDeliveryRequestContextSuccess", contextResponseSchema),
        ),
        ...errorResponses,
      },
    }),
    async (c) => {
      const result = await contextQuery.get(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
      );
      return c.json(
        successBody(presentContext(result, presentOrganization(result.organization))),
        200,
      );
    },
  );

  router.openapi(
    createRoute({
      ...common,
      method: "post",
      path: "/api/v1/admin/delivery-requests/{id}/version-submissions",
      operationId: "submitAdminDeliveryRequestVersion",
      summary: "后台无编辑租约提交任务图版本或恢复历史版本",
      request: {
        params: deliveryRequestPathSchema,
        body: jsonBody(adminVersionSubmissionSchema, "完整任务图或历史版本来源"),
      },
      responses: {
        201: jsonResponse(
          "提交版本",
          successSchema("AdminOfflineDeliveryRequestVersionSuccess", versionSchema),
        ),
        ...errorResponses,
      },
    }),
    async (c) => {
      const version = await workflow.submitVersion(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentVersion(version)), 201);
    },
  );

  return router;
}
