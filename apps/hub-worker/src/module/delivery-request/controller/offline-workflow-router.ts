import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { organizationUserSchema } from "../../organization/app/dto";
import { presentUserOrganization } from "../../organization/controller/organization-http";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import { deliveryRequestPathSchema } from "../app/dto";
import { offlineVersionSubmissionSchema } from "../app/workflow-dto";
import { deliveryRequestErrors as errors } from "../domain/error";
import type { DeliveryRequestContextQuery } from "../service/delivery-request-context-query";
import type { WorkflowService } from "../service/workflow-service";
import { contextSchema, presentContext } from "./delivery-request-context-http";
import { presentVersion, versionSchema } from "../app/workflow-presentation";

const contextResponseSchema = contextSchema(organizationUserSchema, "DeliveryRequestContextView");
const common = { tags: ["交付版本工作流"], security: [{ BearerAuth: [] }] };
const errorResponses = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("组织、成员关系或交付需求不存在", errorResponseSchema),
  409: jsonResponse("Current Version 已变化", errorResponseSchema),
} as const;

export function createOfflineWorkflowRouter(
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
      path: "/api/v1/delivery-requests/{id}/context",
      operationId: "getDeliveryRequestContext",
      summary: "获取一致的交付需求分析上下文",
      request: { params: deliveryRequestPathSchema },
      responses: {
        200: jsonResponse(
          "分析上下文",
          successSchema("DeliveryRequestContextSuccess", contextResponseSchema),
        ),
        ...errorResponses,
      },
    }),
    async (c) => {
      const result = await contextQuery.get(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        c.req.valid("param").id,
      );
      return c.json(
        successBody(
          presentContext(
            result,
            // Hub User 调用必然带成员角色；缺失时 presentUserOrganization 会拒绝渲染。
            presentUserOrganization({
              organization: result.organization,
              ...(result.currentUserRole ? { currentUserRole: result.currentUserRole } : {}),
            }),
          ),
        ),
        200,
      );
    },
  );

  router.openapi(
    createRoute({
      ...common,
      method: "post",
      path: "/api/v1/delivery-requests/{id}/version-submissions",
      operationId: "submitOfflineDeliveryRequestVersion",
      summary: "无编辑租约提交离线生成的交付版本",
      request: {
        params: deliveryRequestPathSchema,
        body: jsonBody(offlineVersionSubmissionSchema, "完整任务图版本"),
      },
      responses: {
        201: jsonResponse(
          "提交版本",
          successSchema("OfflineDeliveryRequestVersionSuccess", versionSchema),
        ),
        ...errorResponses,
      },
    }),
    async (c) => {
      const version = await workflow.submitVersion(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentVersion(version)), 201);
    },
  );

  return router;
}
