import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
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
  createDeliveryRequestRequestSchema,
  createDeliveryRequestRevisionRequestSchema,
  createTaskGroupRequestSchema,
  deliveryRequestPathSchema,
  deliveryRequestRevisionPathSchema,
  deliveryRequestRevisionSchema,
  deliveryRequestSchema,
  listDeliveryRequestsQuerySchema,
  listRevisionsQuerySchema,
  moveDeliveryRequestRequestSchema,
  organizationTaskPathSchema,
  taskGroupPathSchema,
  taskGroupSchema,
  updateTaskGroupRequestSchema,
} from "../app/dto";
import { deliveryRequestErrors as taskErrors } from "../domain/error";
import type { DeliveryRequestService } from "../service/delivery-request-service";
import { presentDeliveryRequest, presentRevision, presentTaskGroup } from "./delivery-request-http";

const groupSuccess = successSchema("TaskGroupSuccess", taskGroupSchema);
const groupListSuccess = successSchema("TaskGroupListSuccess", z.array(taskGroupSchema));
const deletedGroupSuccess = successSchema(
  "DeletedTaskGroupSuccess",
  z.object({ id: z.uuid() }).meta({ id: "DeletedTaskGroupView" }),
);
const deliverySuccess = successSchema("DeliveryRequestSuccess", deliveryRequestSchema);
const deliveryPageSuccess = pageSchema("DeliveryRequestPageSuccess", deliveryRequestSchema);
const revisionSuccess = successSchema(
  "DeliveryRequestRevisionSuccess",
  deliveryRequestRevisionSchema,
);
const revisionPageSuccess = pageSchema(
  "DeliveryRequestRevisionPageSuccess",
  deliveryRequestRevisionSchema,
);

const commonErrors = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("资源不存在", errorResponseSchema),
  409: jsonResponse("资源冲突", errorResponseSchema),
} as const;

export function createDeliveryRequestRouter(service: DeliveryRequestService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw taskErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/organizations/{id}/task-groups",
      summary: "列出任务分组",
      tags: ["任务系统"],
      security: [{ BearerAuth: [] }],
      request: { params: organizationTaskPathSchema },
      responses: { 200: jsonResponse("任务分组列表", groupListSuccess), ...commonErrors },
    }),
    async (c) => {
      const groups = await service.listGroups(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(groups.map(presentTaskGroup)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/organizations/{id}/task-groups",
      summary: "创建任务分组",
      tags: ["任务系统"],
      security: [{ BearerAuth: [] }],
      request: {
        params: organizationTaskPathSchema,
        body: jsonBody(createTaskGroupRequestSchema, "任务分组"),
      },
      responses: { 201: jsonResponse("创建成功", groupSuccess), ...commonErrors },
    }),
    async (c) => {
      const group = await service.createGroup(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentTaskGroup(group)), 201);
    },
  );

  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/task-groups/{id}",
      summary: "重命名任务分组",
      tags: ["任务系统"],
      security: [{ BearerAuth: [] }],
      request: {
        params: taskGroupPathSchema,
        body: jsonBody(updateTaskGroupRequestSchema, "任务分组变更"),
      },
      responses: { 200: jsonResponse("修改成功", groupSuccess), ...commonErrors },
    }),
    async (c) => {
      const group = await service.updateGroup(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentTaskGroup(group)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/task-groups/{id}",
      summary: "删除任务分组并迁移需求",
      tags: ["任务系统"],
      security: [{ BearerAuth: [] }],
      request: { params: taskGroupPathSchema },
      responses: { 200: jsonResponse("删除成功", deletedGroupSuccess), ...commonErrors },
    }),
    async (c) => {
      const result = await service.deleteGroup(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
        c.get("requestId"),
      );
      return c.json(successBody(result), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/organizations/{id}/delivery-requests",
      summary: "创建交付需求",
      tags: ["交付需求"],
      security: [{ BearerAuth: [] }],
      request: {
        params: organizationTaskPathSchema,
        body: jsonBody(createDeliveryRequestRequestSchema, "交付需求"),
      },
      responses: { 201: jsonResponse("创建成功", deliverySuccess), ...commonErrors },
    }),
    async (c) => {
      const request = await service.createDeliveryRequest(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentDeliveryRequest(request)), 201);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/organizations/{id}/delivery-requests",
      summary: "列出交付需求",
      tags: ["交付需求"],
      security: [{ BearerAuth: [] }],
      request: { params: organizationTaskPathSchema, query: listDeliveryRequestsQuerySchema },
      responses: { 200: jsonResponse("交付需求列表", deliveryPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const page = await service.listDeliveryRequests(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("query"),
        c.req.valid("param").id,
      );
      return c.json(
        pageBody(
          page.items.map((item) => presentDeliveryRequest(item.request)),
          page.nextCursor,
        ),
        200,
      );
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/delivery-requests/{id}",
      summary: "获取交付需求当前快照",
      tags: ["交付需求"],
      security: [{ BearerAuth: [] }],
      request: { params: deliveryRequestPathSchema },
      responses: { 200: jsonResponse("交付需求", deliverySuccess), ...commonErrors },
    }),
    async (c) => {
      const request = await service.getDeliveryRequest(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(presentDeliveryRequest(request)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/delivery-requests/{id}/task-group",
      summary: "移动交付需求分组",
      tags: ["交付需求"],
      security: [{ BearerAuth: [] }],
      request: {
        params: deliveryRequestPathSchema,
        body: jsonBody(moveDeliveryRequestRequestSchema, "目标分组"),
      },
      responses: { 200: jsonResponse("移动成功", deliverySuccess), ...commonErrors },
    }),
    async (c) => {
      const request = await service.moveDeliveryRequest(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentDeliveryRequest(request)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/delivery-requests/{id}/revisions",
      summary: "追加交付需求修订",
      tags: ["交付需求"],
      security: [{ BearerAuth: [] }],
      request: {
        params: deliveryRequestPathSchema,
        body: jsonBody(createDeliveryRequestRevisionRequestSchema, "完整需求快照"),
      },
      responses: { 200: jsonResponse("修订成功", deliverySuccess), ...commonErrors },
    }),
    async (c) => {
      const request = await service.appendRevision(
        actorFromRequest(c.req.raw, ActorType.HubUser),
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
      path: "/api/v1/delivery-requests/{id}/revisions",
      summary: "列出交付需求修订",
      tags: ["交付需求"],
      security: [{ BearerAuth: [] }],
      request: { params: deliveryRequestPathSchema, query: listRevisionsQuerySchema },
      responses: { 200: jsonResponse("修订列表", revisionPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const page = await service.listRevisions(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentRevision), page.nextCursor), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/delivery-requests/{id}/revisions/{revisionNumber}",
      summary: "获取指定交付需求修订",
      tags: ["交付需求"],
      security: [{ BearerAuth: [] }],
      request: { params: deliveryRequestRevisionPathSchema },
      responses: { 200: jsonResponse("修订详情", revisionSuccess), ...commonErrors },
    }),
    async (c) => {
      const params = c.req.valid("param");
      const revision = await service.getRevision(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        params.id,
        params.revisionNumber,
      );
      return c.json(successBody(presentRevision(revision)), 200);
    },
  );

  return router;
}
