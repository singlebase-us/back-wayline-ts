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
import {
  createOrganizationRequestSchema,
  listOrganizationsQuerySchema,
  organizationPathSchema,
  organizationUserSchema,
  updateOrganizationRequestSchema,
} from "../app/dto";
import {
  listOrganizationMembersQuerySchema,
  organizationMemberSchema,
} from "../app/invitation-dto";
import { organizationErrors } from "../domain/error";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import type { OrganizationService } from "../service/organization-service";
import { presentUserOrganization } from "./organization-http";
import { presentMember } from "./invitation-http";

const organizationSuccessSchema = successSchema("OrganizationUserSuccess", organizationUserSchema);
const organizationPageSchema = pageSchema("OrganizationUserPageSuccess", organizationUserSchema);
const memberPageSchema = pageSchema("OrganizationMemberPageSuccess", organizationMemberSchema);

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
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentUserOrganization(result)), 201);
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
      const page = await service.list(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentUserOrganization), page.nextCursor), 200);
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
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        c.req.valid("param").id,
      );
      return c.json(successBody(presentUserOrganization(result)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/organizations/{id}/members",
      summary: "列出组织成员",
      tags: ["组织"],
      security: [{ BearerAuth: [] }],
      request: { params: organizationPathSchema, query: listOrganizationMembersQuerySchema },
      responses: {
        200: jsonResponse("成员列表", memberPageSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
        404: jsonResponse("组织不存在", errorResponseSchema),
      },
    }),
    async (c) => {
      const page = await service.listMembers(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentMember), page.nextCursor), 200);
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
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentUserOrganization(result)), 200);
    },
  );
  return router;
}
