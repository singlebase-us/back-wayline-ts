import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonResponse,
  pageBody,
  pageSchema,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { pageQuerySchema } from "../../shared/app/pagination";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import { developerProfileSchema } from "../app/dto";
import { developerProfileErrors } from "../domain/error";
import type { DeveloperProfileService } from "../service/developer-profile-service";
import { presentDeveloperProfile } from "./developer-profile-http";

const pathSchema = z.object({ id: z.uuid() });
const profileSuccessSchema = successSchema("DeveloperProfileSuccess", developerProfileSchema);
const profilePageSchema = pageSchema("DeveloperProfilePageSuccess", developerProfileSchema);

export function createDeveloperProfileRouter(service: DeveloperProfileService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw developerProfileErrors.invalidInput;
    },
  });
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/developer-profiles",
      summary: "列出开发者资料",
      tags: ["开发者资料"],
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
      const page = await service.list(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentDeveloperProfile), page.nextCursor), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/developer-profiles/{id}",
      summary: "获取开发者资料",
      tags: ["开发者资料"],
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
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(presentDeveloperProfile(profile)), 200);
    },
  );
  return router;
}
