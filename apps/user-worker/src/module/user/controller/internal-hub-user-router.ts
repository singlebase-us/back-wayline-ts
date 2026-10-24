import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { internalHeaders } from "@wayline/contracts";
import {
  createErrorResponseSchema,
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { hubUserProfileLookupResponseSchema, lookupHubUserProfilesRequestSchema } from "../app/dto";
import { userErrors } from "../domain/error";
import type { UserService } from "../service/user-service";
import { presentHubUserProfile } from "./user-http";

const lookupSuccessSchema = successSchema(
  "HubUserProfileLookupSuccess",
  hubUserProfileLookupResponseSchema,
);
const errorSchema = createErrorResponseSchema("HubUserProfileLookupErrorResponse");

/**
 * 服务间批量资料查询，只给 hub 的组织成员与邀请视图补显示名。
 *
 * 不校验调用方身份，只做一条存在性检查：缺少 `X-Tenant-ID` 即 401。这条路由对外不可达依赖两条前提
 * ——Gateway 无条件剥离客户端提交的 `X-Tenant-ID`（见 `trustedHeaders`），且用户服务不直接暴露公网。
 * 任一前提失效时，这里必须升级为共享密钥校验。
 */
export function createInternalHubUserRouter(service: UserService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw userErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/internal/hub-users/lookup",
      summary: "内部批量查询 Hub 用户资料",
      description: `服务间调用，不对外。必须携带 ${internalHeaders.tenantId}；只返回用户名与头像，响应不含邮箱。`,
      tags: ["内部 Hub 用户"],
      request: {
        body: jsonBody(lookupHubUserProfilesRequestSchema, "Hub User id 集合"),
      },
      responses: {
        200: jsonResponse("资料查询成功", lookupSuccessSchema),
        400: jsonResponse("请求不合法", errorSchema),
        401: jsonResponse("缺少内部调用标识", errorSchema),
      },
    }),
    async (c) => {
      if (!c.req.header(internalHeaders.tenantId)) throw userErrors.unauthorized;
      const profiles = await service.lookupHubUserProfiles(c.req.valid("json").ids);
      return c.json(successBody({ items: profiles.map(presentHubUserProfile) }), 200);
    },
  );

  return router;
}
