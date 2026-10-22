import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  ActorType,
  resolveTrustedCliAuthorization,
  type ActorContext,
} from "@wayline/common/identity";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import {
  deliveryRequestSchema,
  organizationDeliveryRequestPathSchema,
  updateDeliveryRequestContentSchema,
} from "../app/dto";
import { deliveryRequestErrors as errors } from "../domain/error";
import type { DeliveryRequestService } from "../service/delivery-request-service";
import { presentDeliveryRequest } from "./delivery-request-http";

const deliverySuccess = successSchema("AgentDeliveryRequestSuccess", deliveryRequestSchema);
const errorResponses = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("缺少有效的 CLI 授权上下文", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("组织、成员关系或交付需求不存在", errorResponseSchema),
  409: jsonResponse("lock_version 冲突", errorResponseSchema),
} as const;

export function createAgentDeliveryRequestRouter(service: DeliveryRequestService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw errors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/agent/organizations/{organizationId}/delivery-requests/{deliveryRequestId}",
      summary: "Agent 修改交付需求标题与描述",
      tags: ["Agent 交付需求"],
      security: [{ BearerAuth: [] }],
      request: {
        params: organizationDeliveryRequestPathSchema,
        body: jsonBody(updateDeliveryRequestContentSchema, "需求标题与描述"),
      },
      responses: {
        200: jsonResponse("需求内容更新成功", deliverySuccess),
        ...errorResponses,
      },
    }),
    async (c) => {
      const path = c.req.valid("param");
      const request = await service.updateContent(
        agentActorFromRequest(c.req.raw),
        path.deliveryRequestId,
        c.req.valid("json"),
        c.get("requestId"),
        { expectedOrganizationId: path.organizationId },
      );
      return c.json(successBody(presentDeliveryRequest(request)), 200);
    },
  );

  return router;
}

function agentActorFromRequest(request: Request): ActorContext {
  const actor = actorFromRequest(request, ActorType.HubUser);
  if (!actor || !resolveTrustedCliAuthorization(request.headers)) {
    throw errors.authenticationRequired;
  }
  return actor;
}
