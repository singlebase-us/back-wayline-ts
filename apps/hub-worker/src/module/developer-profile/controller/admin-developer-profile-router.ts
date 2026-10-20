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
  createDeveloperProfileRequestSchema,
  developerAvatarUploadResponseSchema,
  developerProfileSchema,
  deletedDeveloperProfileSchema,
  listAdminDeveloperProfilesQuerySchema,
  setDeveloperAvatarRequestSchema,
  updateDeveloperProfileRequestSchema,
  uploadDeveloperAvatarFormSchema,
} from "../app/dto";
import { developerProfileErrors } from "../domain/error";
import type { DeveloperProfileService } from "../service/developer-profile-service";
import { presentDeveloperAvatarUpload, presentDeveloperProfile } from "./developer-profile-http";

const pathSchema = z.object({ id: z.uuid() });
const profileSuccessSchema = successSchema("AdminDeveloperProfileSuccess", developerProfileSchema);
const profilePageSchema = pageSchema("AdminDeveloperProfilePageSuccess", developerProfileSchema);
const avatarUploadSuccessSchema = successSchema(
  "AdminDeveloperAvatarUploadSuccess",
  developerAvatarUploadResponseSchema,
);
const deletedSuccessSchema = successSchema(
  "AdminDeveloperProfileDeletedSuccess",
  deletedDeveloperProfileSchema,
);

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
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentDeveloperProfile(profile)), 201);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/developer-profiles/avatar",
      summary: "后台上传开发者头像",
      description: "上传、压缩并存储头像图片；本接口不修改任何开发者资料。",
      tags: ["后台开发者资料"],
      security: [{ BearerAuth: [] }],
      request: {
        body: {
          required: true,
          description: "头像图片，支持 JPEG、PNG 和 WebP，最大 10 MiB",
          content: { "multipart/form-data": { schema: uploadDeveloperAvatarFormSchema } },
        },
      },
      responses: {
        201: jsonResponse("头像上传成功", avatarUploadSuccessSchema),
        400: jsonResponse("图片格式或大小不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
        503: jsonResponse("头像存储不可用", errorResponseSchema),
      },
    }),
    async (c) => {
      const { file } = c.req.valid("form");
      const upload = await service.uploadAvatar(actorFromRequest(c.req.raw, ActorType.AdminUser), {
        filename: file.name,
        contentType: file.type,
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
      return c.json(successBody(presentDeveloperAvatarUpload(upload)), 201);
    },
  );
  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/developer-profiles/{id}/avatar",
      summary: "后台设置开发者头像",
      description: "验证 OSS object path 存在后，将其保存到开发者资料。",
      tags: ["后台开发者资料"],
      security: [{ BearerAuth: [] }],
      request: {
        params: pathSchema,
        body: jsonBody(setDeveloperAvatarRequestSchema, "待设置的头像 OSS path"),
      },
      responses: {
        200: jsonResponse("头像设置成功", profileSuccessSchema),
        400: jsonResponse("URI 不合法或头像对象不存在", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
        404: jsonResponse("资料不存在", errorResponseSchema),
        503: jsonResponse("头像存储不可用", errorResponseSchema),
      },
    }),
    async (c) => {
      const profile = await service.setAvatar(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentDeveloperProfile(profile)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/developer-profiles",
      summary: "后台列出开发者资料",
      tags: ["后台开发者资料"],
      security: [{ BearerAuth: [] }],
      request: { query: listAdminDeveloperProfilesQuerySchema },
      responses: {
        200: jsonResponse("开发者资料列表", profilePageSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
      },
    }),
    async (c) => {
      const page = await service.list(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentDeveloperProfile), page.nextCursor), 200);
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
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(presentDeveloperProfile(profile)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/admin/developer-profiles/{id}",
      summary: "后台软删除开发者资料",
      tags: ["后台开发者资料"],
      security: [{ BearerAuth: [] }],
      request: { params: pathSchema },
      responses: {
        200: jsonResponse("删除成功", deletedSuccessSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
        404: jsonResponse("资料不存在", errorResponseSchema),
      },
    }),
    async (c) => {
      const result = await service.softDelete(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.get("requestId"),
      );
      return c.json(successBody(result), 200);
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
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentDeveloperProfile(profile)), 200);
    },
  );
  return router;
}
