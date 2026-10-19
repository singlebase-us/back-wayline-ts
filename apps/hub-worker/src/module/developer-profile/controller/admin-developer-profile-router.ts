import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { pageQuerySchema } from "../../shared/app/pagination";
import {
  actorFromRequest,
  errorResponseSchema,
  jsonBody,
  jsonResponse,
  pageSchema,
  successSchema,
} from "../../shared/controller/http";
import {
  createDeveloperProfileRequestSchema,
  developerProfileSchema,
  updateDeveloperProfileRequestSchema,
} from "../app/dto";
import { developerProfileErrors } from "../domain/error";
import type { DeveloperProfileService } from "../service/developer-profile-service";
import { presentDeveloperProfile } from "./developer-profile-http";

const pathSchema = z.object({ id: z.uuid() });
const profileSuccessSchema = successSchema("AdminDeveloperProfileSuccess", developerProfileSchema);
const profilePageSchema = pageSchema("AdminDeveloperProfilePageSuccess", developerProfileSchema);

export function createAdminDeveloperProfileRouter(service: DeveloperProfileService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw developerProfileErrors.invalidInput;
    },
  });
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/developer-profiles",
      summary: "后台创建开发者资料",
      tags: ["后台开发者资料"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(createDeveloperProfileRequestSchema, "开发者资料") },
      responses: {
        201: jsonResponse("创建成功", profileSuccessSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
      },
    }),
    async (c) => {
      const profile = await service.create(
        actorFromRequest(c.req.raw, "admin"),
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(
        { code: 0 as const, message: "ok" as const, data: presentDeveloperProfile(profile) },
        201,
      );
    },
  );
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/developer-profiles",
      summary: "后台列出开发者资料",
      tags: ["后台开发者资料"],
      security: [{ BearerAuth: [] }],
      request: { query: pageQuerySchema },
      responses: {
        200: jsonResponse("开发者资料列表", profilePageSchema),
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
      });
      return c.json(
        {
          code: 0 as const,
          message: "ok" as const,
          data: {
            items: page.items.map(presentDeveloperProfile),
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
      path: "/api/v1/admin/developer-profiles/{id}",
      summary: "后台获取开发者资料",
      tags: ["后台开发者资料"],
      security: [{ BearerAuth: [] }],
      request: { params: pathSchema },
      responses: {
        200: jsonResponse("开发者资料", profileSuccessSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
        404: jsonResponse("资料不存在", errorResponseSchema),
      },
    }),
    async (c) => {
      const profile = await service.get(
        actorFromRequest(c.req.raw, "admin"),
        c.req.valid("param").id,
      );
      return c.json(
        { code: 0 as const, message: "ok" as const, data: presentDeveloperProfile(profile) },
        200,
      );
    },
  );
  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/developer-profiles/{id}",
      summary: "后台修改开发者资料",
      tags: ["后台开发者资料"],
      security: [{ BearerAuth: [] }],
      request: {
        params: pathSchema,
        body: jsonBody(updateDeveloperProfileRequestSchema, "资料变更"),
      },
      responses: {
        200: jsonResponse("修改成功", profileSuccessSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
        404: jsonResponse("资料不存在", errorResponseSchema),
      },
    }),
    async (c) => {
      const profile = await service.update(
        actorFromRequest(c.req.raw, "admin"),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(
        { code: 0 as const, message: "ok" as const, data: presentDeveloperProfile(profile) },
        200,
      );
    },
  );
  return router;
}
