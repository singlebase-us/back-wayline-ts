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
  deliveryRequestRevisionPathSchema,
  deliveryRequestRevisionSchema,
  deliveryRequestSchema,
  listAdminDeliveryRequestsQuerySchema,
  listRevisionsQuerySchema,
  updateDeliveryRequestStatusSchema,
} from "../app/dto";
import { deliveryRequestErrors as taskErrors } from "../domain/error";
import type { DeliveryRequestService } from "../service/delivery-request-service";
import {
  presentAdminDeliveryRequestListItem,
  presentDeliveryRequest,
  presentRevision,
} from "./delivery-request-http";

const deliverySuccess = successSchema("AdminDeliveryRequestSuccess", deliveryRequestSchema);
const deliveryPageSuccess = pageSchema(
  "AdminDeliveryRequestPageSuccess",
  adminDeliveryRequestListItemSchema,
);
const revisionSuccess = successSchema(
  "AdminDeliveryRequestRevisionSuccess",
  deliveryRequestRevisionSchema,
);
const revisionPageSuccess = pageSchema(
  "AdminDeliveryRequestRevisionPageSuccess",
  deliveryRequestRevisionSchema,
);
const commonErrors = {
  400: jsonResponse("请求或任务图不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("资源不存在", errorResponseSchema),
  409: jsonResponse("资源、revision 或幂等键冲突", errorResponseSchema),
} as const;

export function createAdminDeliveryRequestRouter(service: DeliveryRequestService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw taskErrors.invalidInput;
    },
  });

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
      method: "get",
      path: "/api/v1/admin/delivery-requests/{id}/revisions",
      summary: "后台列出交付需求修订",
      tags: ["后台任务系统"],
      security: [{ BearerAuth: [] }],
      request: { params: deliveryRequestPathSchema, query: listRevisionsQuerySchema },
      responses: { 200: jsonResponse("修订列表", revisionPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const page = await service.listRevisions(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentRevision), page.nextCursor), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/delivery-requests/{id}/revisions/{revisionNumber}",
      summary: "后台获取指定交付需求修订",
      tags: ["后台任务系统"],
      security: [{ BearerAuth: [] }],
      request: { params: deliveryRequestRevisionPathSchema },
      responses: { 200: jsonResponse("修订详情", revisionSuccess), ...commonErrors },
    }),
    async (c) => {
      const params = c.req.valid("param");
      const revision = await service.getRevision(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        params.id,
        params.revisionNumber,
      );
      return c.json(successBody(presentRevision(revision)), 200);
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
