import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  createErrorResponseSchema,
  jsonBody,
  jsonResponse,
  pageBody,
  pageSchema,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import {
  adminHubUserPathSchema,
  adminHubUserResponseSchema,
  deletedHubUserSchema,
  listAdminHubUsersQuerySchema,
  updateHubUserByAdminRequestSchema,
} from "../app/dto";
import { userErrors } from "../domain/error";
import type { UserService } from "../service/user-service";
import { actorFromRequest } from "./user-router";
import { presentAdminHubUser } from "./user-http";

const errorSchema = createErrorResponseSchema("AdminHubUserErrorResponse");
const userSuccessSchema = successSchema("AdminHubUserSuccess", adminHubUserResponseSchema);
const userPageSchema = pageSchema("AdminHubUserPageSuccess", adminHubUserResponseSchema);
const deletedSuccessSchema = successSchema("AdminHubUserDeletedSuccess", deletedHubUserSchema);

export function createAdminHubUserRouter(service: UserService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw userErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/hub-users",
      summary: "后台列出和搜索 Hub 用户",
      tags: ["后台 Hub 用户"],
      security: [{ BearerAuth: [] }],
      request: { query: listAdminHubUsersQuerySchema },
      responses: adminResponses("Hub 用户列表", userPageSchema),
    }),
    async (c) => {
      const page = await service.listHubUsersByAdmin(
        actorFromRequest(c.req.raw, ActorType.AdminUser).id,
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentAdminHubUser), page.nextCursor), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/hub-users/{id}",
      summary: "后台获取 Hub 用户详情",
      tags: ["后台 Hub 用户"],
      security: [{ BearerAuth: [] }],
      request: { params: adminHubUserPathSchema },
      responses: adminResponses("Hub 用户详情", userSuccessSchema, true),
    }),
    async (c) => {
      const user = await service.getHubUserByAdmin(
        actorFromRequest(c.req.raw, ActorType.AdminUser).id,
        c.req.valid("param").id,
      );
      return c.json(successBody(presentAdminHubUser(user)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/hub-users/{id}",
      summary: "后台编辑、禁用或启用 Hub 用户",
      tags: ["后台 Hub 用户"],
      security: [{ BearerAuth: [] }],
      request: {
        params: adminHubUserPathSchema,
        body: jsonBody(updateHubUserByAdminRequestSchema, "Hub 用户资料或状态变更"),
      },
      responses: {
        ...adminResponses("修改成功", userSuccessSchema, true),
        409: jsonResponse("邮箱已存在", errorSchema),
      },
    }),
    async (c) => {
      const user = await service.updateHubUserByAdmin(
        actorFromRequest(c.req.raw, ActorType.AdminUser).id,
        c.req.valid("param").id,
        c.req.valid("json"),
      );
      return c.json(successBody(presentAdminHubUser(user)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/admin/hub-users/{id}",
      summary: "后台软删除 Hub 用户",
      tags: ["后台 Hub 用户"],
      security: [{ BearerAuth: [] }],
      request: { params: adminHubUserPathSchema },
      responses: adminResponses("删除成功", deletedSuccessSchema, true),
    }),
    async (c) => {
      const result = await service.deleteHubUserByAdmin(
        actorFromRequest(c.req.raw, ActorType.AdminUser).id,
        c.req.valid("param").id,
      );
      return c.json(successBody(result), 200);
    },
  );

  return router;
}

function adminResponses(
  description: string,
  schema: ReturnType<typeof successSchema>,
  notFound = false,
) {
  return {
    200: jsonResponse(description, schema),
    400: jsonResponse("请求不合法", errorSchema),
    401: jsonResponse("未认证", errorSchema),
    403: jsonResponse("身份类型无权访问或管理员已禁用", errorSchema),
    ...(notFound ? { 404: jsonResponse("Hub 用户不存在", errorSchema) } : {}),
  };
}
