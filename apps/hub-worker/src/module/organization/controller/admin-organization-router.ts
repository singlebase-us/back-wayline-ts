import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  actorFromRequest,
  errorResponseSchema,
  jsonResponse,
  pageQuerySchema,
  pageSchema,
  successSchema,
} from "../../shared/controller/http";
import { organizationErrors } from "../domain/error";
import type { OrganizationService } from "../service/organization-service";
import {
  deletedOrganizationSchema,
  organizationAdminSchema,
  organizationStatusSchema,
  presentOrganization,
} from "./organization-http";

const pathSchema = z.object({ id: z.uuid() });
const listQuerySchema = pageQuerySchema.extend({
  status: organizationStatusSchema.optional(),
  owner_hub_user_id: z.uuid().optional(),
});
const organizationSuccessSchema = successSchema(
  "OrganizationAdminSuccess",
  organizationAdminSchema,
);
const organizationPageSchema = pageSchema("OrganizationAdminPageSuccess", organizationAdminSchema);
const deletedSuccessSchema = successSchema("OrganizationDeletedSuccess", deletedOrganizationSchema);

export function createAdminOrganizationRouter(service: OrganizationService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw organizationErrors.invalidInput;
    },
  });
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/organizations",
      summary: "后台列出组织",
      tags: ["后台组织"],
      security: [{ BearerAuth: [] }],
      request: { query: listQuerySchema },
      responses: {
        200: jsonResponse("组织列表", organizationPageSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
      },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const page = await service.list(actorFromRequest(c.req.raw, "admin"), {
        limit: query.limit,
        ...(query.cursor ? { cursor: query.cursor } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.owner_hub_user_id ? { ownerHubUserId: query.owner_hub_user_id } : {}),
      });
      return c.json(
        {
          code: 0 as const,
          message: "ok" as const,
          data: {
            items: page.items.map((item) => presentOrganization(item.organization)),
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
      path: "/api/v1/admin/organizations/{id}",
      summary: "后台获取组织详情",
      tags: ["后台组织"],
      security: [{ BearerAuth: [] }],
      request: { params: pathSchema },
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
        actorFromRequest(c.req.raw, "admin"),
        c.req.valid("param").id,
      );
      return c.json(
        {
          code: 0 as const,
          message: "ok" as const,
          data: presentOrganization(result.organization),
        },
        200,
      );
    },
  );
  router.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/admin/organizations/{id}",
      summary: "后台软删除组织",
      tags: ["后台组织"],
      security: [{ BearerAuth: [] }],
      request: { params: pathSchema },
      responses: {
        200: jsonResponse("删除成功", deletedSuccessSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
        404: jsonResponse("组织不存在", errorResponseSchema),
      },
    }),
    async (c) => {
      const result = await service.softDelete(
        actorFromRequest(c.req.raw, "admin"),
        c.req.valid("param").id,
        c.get("requestId"),
      );
      return c.json({ code: 0 as const, message: "ok" as const, data: result }, 200);
    },
  );
  return router;
}
