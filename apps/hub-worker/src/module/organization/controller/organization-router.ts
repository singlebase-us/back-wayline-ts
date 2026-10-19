import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  createOrganizationRequestSchema,
  listOrganizationsQuerySchema,
  organizationPathSchema,
  organizationUserSchema,
  updateOrganizationRequestSchema,
} from "../app/dto";
import { organizationErrors } from "../domain/error";
import {
  actorFromRequest,
  errorResponseSchema,
  jsonBody,
  jsonResponse,
  pageSchema,
  successSchema,
} from "../../shared/controller/http";
import type { OrganizationService } from "../service/organization-service";
import { presentUserOrganization } from "./organization-http";

const organizationSuccessSchema = successSchema("OrganizationUserSuccess", organizationUserSchema);
const organizationPageSchema = pageSchema("OrganizationUserPageSuccess", organizationUserSchema);

export function createOrganizationRouter(service: OrganizationService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw organizationErrors.invalidInput;
    },
  });
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/organizations",
      summary: "创建组织",
      tags: ["组织"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(createOrganizationRequestSchema, "组织信息") },
      responses: {
        201: jsonResponse("创建成功", organizationSuccessSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
      },
    }),
    async (c) => {
      const result = await service.create(
        actorFromRequest(c.req.raw, "user"),
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(
        { code: 0 as const, message: "ok" as const, data: presentUserOrganization(result) },
        201,
      );
    },
  );
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/organizations",
      summary: "列出当前用户的组织",
      tags: ["组织"],
      security: [{ BearerAuth: [] }],
      request: { query: listOrganizationsQuerySchema },
      responses: {
        200: jsonResponse("组织列表", organizationPageSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
      },
    }),
    async (c) => {
      const page = await service.list(actorFromRequest(c.req.raw, "user"), c.req.valid("query"));
      return c.json(
        {
          code: 0 as const,
          message: "ok" as const,
          data: {
            items: page.items.map(presentUserOrganization),
            next_cursor: page.nextCursor,
          },
        },
        200,
      );
    },
  );
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/organizations/{id}",
      summary: "获取组织详情",
      tags: ["组织"],
      security: [{ BearerAuth: [] }],
      request: { params: organizationPathSchema },
      responses: {
        200: jsonResponse("组织详情", organizationSuccessSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
        404: jsonResponse("组织不存在", errorResponseSchema),
      },
    }),
    async (c) => {
      const result = await service.get(
        actorFromRequest(c.req.raw, "user"),
        c.req.valid("param").id,
      );
      return c.json(
        { code: 0 as const, message: "ok" as const, data: presentUserOrganization(result) },
        200,
      );
    },
  );
  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/organizations/{id}",
      summary: "修改组织",
      tags: ["组织"],
      security: [{ BearerAuth: [] }],
      request: {
        params: organizationPathSchema,
        body: jsonBody(updateOrganizationRequestSchema, "组织变更"),
      },
      responses: {
        200: jsonResponse("修改成功", organizationSuccessSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("无权修改", errorResponseSchema),
        404: jsonResponse("组织不存在", errorResponseSchema),
        409: jsonResponse("状态冲突", errorResponseSchema),
      },
    }),
    async (c) => {
      const result = await service.update(
        actorFromRequest(c.req.raw, "user"),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(
        { code: 0 as const, message: "ok" as const, data: presentUserOrganization(result) },
        200,
      );
    },
  );
  return router;
}
