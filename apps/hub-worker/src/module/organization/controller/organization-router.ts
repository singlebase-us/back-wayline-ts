import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { organizationErrors } from "../domain/error";
import {
  actorFromRequest,
  errorResponseSchema,
  jsonBody,
  jsonResponse,
  pageQuerySchema,
  pageSchema,
  successSchema,
} from "../../shared/controller/http";
import type { OrganizationService } from "../service/organization-service";
import {
  organizationStatusSchema,
  organizationUserSchema,
  presentUserOrganization,
} from "./organization-http";

const pathSchema = z.object({ id: z.uuid() });
const listQuerySchema = pageQuerySchema.extend({ status: organizationStatusSchema.optional() });
const organizationNameSchema = z.string().min(1).max(255);
const createSchema = z
  .object({ name: organizationNameSchema })
  .strict()
  .openapi("CreateOrganizationRequest");
const updateSchema = z
  .object({ name: organizationNameSchema.optional(), status: organizationStatusSchema.optional() })
  .strict()
  .refine((value) => value.name !== undefined || value.status !== undefined)
  .openapi("UpdateOrganizationRequest");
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
      request: { body: jsonBody(createSchema, "组织信息") },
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
      const page = await service.list(actorFromRequest(c.req.raw, "user"), {
        limit: query.limit,
        ...(query.cursor ? { cursor: query.cursor } : {}),
        ...(query.status ? { status: query.status } : {}),
      });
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
      request: { params: pathSchema, body: jsonBody(updateSchema, "组织变更") },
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
      const body = c.req.valid("json");
      const result = await service.update(
        actorFromRequest(c.req.raw, "user"),
        c.req.valid("param").id,
        {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
        },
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
