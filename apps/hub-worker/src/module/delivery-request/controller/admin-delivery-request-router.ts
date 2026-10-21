import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonBody,
  jsonResponse,
  pageBody,
  pageSchema,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import {
  adminDeliveryRequestListItemSchema,
  deliveryRequestPathSchema,
  deliveryRequestSchema,
  listAdminDeliveryRequestsQuerySchema,
  updateDeliveryRequestContentSchema,
  updateDeliveryRequestStatusSchema,
} from "../app/dto";
import { deliveryRequestErrors as taskErrors } from "../domain/error";
import type { DeliveryRequestService } from "../service/delivery-request-service";
import {
  presentAdminDeliveryRequestListItem,
  presentDeliveryRequest,
} from "./delivery-request-http";

const deliverySuccess = successSchema("AdminDeliveryRequestSuccess", deliveryRequestSchema);
const deliveryPageSuccess = pageSchema(
  "AdminDeliveryRequestPageSuccess",
  adminDeliveryRequestListItemSchema,
);
const commonErrors = {
  400: jsonResponse("请求或任务图不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("资源不存在", errorResponseSchema),
  409: jsonResponse("资源状态或 lock_version 冲突", errorResponseSchema),
} as const;

export function createAdminDeliveryRequestRouter(service: DeliveryRequestService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw taskErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/delivery-requests/{id}/content",
      summary: "后台修改交付需求展示内容",
      tags: ["后台任务系统"],
      security: [{ BearerAuth: [] }],
      request: {
        params: deliveryRequestPathSchema,
        body: jsonBody(updateDeliveryRequestContentSchema, "需求标题与描述"),
      },
      responses: { 200: jsonResponse("需求内容更新成功", deliverySuccess), ...commonErrors },
    }),
    async (c) => {
      const request = await service.updateContent(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentDeliveryRequest(request)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/delivery-requests",
      summary: "后台列出交付需求",
      tags: ["后台任务系统"],
      security: [{ BearerAuth: [] }],
      request: { query: listAdminDeliveryRequestsQuerySchema },
      responses: { 200: jsonResponse("交付需求列表", deliveryPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const page = await service.listDeliveryRequests(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("query"),
      );
      return c.json(
        pageBody(page.items.map(presentAdminDeliveryRequestListItem), page.nextCursor),
        200,
      );
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/delivery-requests/{id}",
      summary: "后台获取交付需求",
      tags: ["后台任务系统"],
      security: [{ BearerAuth: [] }],
      request: { params: deliveryRequestPathSchema },
      responses: { 200: jsonResponse("交付需求", deliverySuccess), ...commonErrors },
    }),
    async (c) => {
      const request = await service.getDeliveryRequest(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(presentDeliveryRequest(request)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/delivery-requests/{id}",
      summary: "后台变更交付需求状态",
      tags: ["后台任务系统"],
      security: [{ BearerAuth: [] }],
      request: {
        params: deliveryRequestPathSchema,
        body: jsonBody(updateDeliveryRequestStatusSchema, "状态变更"),
      },
      responses: { 200: jsonResponse("状态变更成功", deliverySuccess), ...commonErrors },
    }),
    async (c) => {
      const request = await service.updateStatus(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentDeliveryRequest(request)), 200);
    },
  );

  return router;
}
