import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { internalHeaders } from "@wayline/contracts";
import {
  createDownloadRequestSchema,
  createUploadRequestSchema,
  deleteObjectRequestSchema,
  downloadResponseSchema,
  objectMetadataResponseSchema,
  objectPathSchema,
  objectQuerySchema,
  uploadResponseSchema,
} from "../app/dto";
import { ossErrors } from "../domain/error";
import type { Actor } from "../domain/object-storage";
import type { ObjectService } from "../service/object-service";

const errorSchema = z
  .object({ code: z.number().int(), message: z.string() })
  .openapi("OssErrorResponse");
const objectContentParamsSchema = z.object({
  path: objectPathSchema.openapi({
    param: { name: "path", in: "path" },
    description: "完整对象路径，可包含多级目录",
    example: "avatar/user/9f723f10-b43b-4a79-9a22-97c1de38cf27/object-id-avatar.png",
  }),
});

export function createObjectRouter(service: ObjectService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw ossErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/objects/upload-url",
      summary: "创建一次性对象上传 URL",
      description: "对象路径由服务端生成；客户端使用 PUT 将文件直接上传到 Supabase Storage。",
      tags: ["对象存储"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(createUploadRequestSchema, "上传对象信息") },
      responses: objectResponses(201, "上传 URL 创建成功", "UploadSuccess", uploadResponseSchema),
    }),
    async (c) => {
      const data = await service.createUpload(actor(c.req.raw.headers), c.req.valid("json"));
      return c.json({ code: 0 as const, message: "ok" as const, data }, 201);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/objects/download-url",
      summary: "创建私有对象下载 URL",
      tags: ["对象存储"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(createDownloadRequestSchema, "对象路径和有效期") },
      responses: objectResponses(
        200,
        "下载 URL 创建成功",
        "DownloadSuccess",
        downloadResponseSchema,
      ),
    }),
    async (c) => {
      const data = await service.createDownload(actor(c.req.raw.headers), c.req.valid("json"));
      return c.json({ code: 0 as const, message: "ok" as const, data }, 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/objects/metadata",
      summary: "读取对象元数据",
      tags: ["对象存储"],
      security: [{ BearerAuth: [] }],
      request: { query: objectQuerySchema },
      responses: objectResponses(
        200,
        "对象元数据",
        "ObjectMetadataSuccess",
        objectMetadataResponseSchema,
      ),
    }),
    async (c) => {
      const data = await service.metadata(actor(c.req.raw.headers), c.req.valid("query").path);
      return c.json({ code: 0 as const, message: "ok" as const, data }, 200);
    },
  );

  router.openAPIRegistry.registerPath(createContentRoute());
  router.openapi(
    {
      ...createContentRoute(),
      path: "/api/v1/objects/content/{path{.+}}",
      hide: true,
    },
    async (c) => {
      const download = await service.createDownload(actor(c.req.raw.headers), {
        path: c.req.valid("param").path,
        expiresIn: undefined,
      });
      return c.redirect(download.signed_url, 302);
    },
  );

  router.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/objects",
      summary: "删除当前身份拥有的对象",
      tags: ["对象存储"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(deleteObjectRequestSchema, "待删除对象路径") },
      responses: objectResponses(200, "对象已删除", "DeleteObjectSuccess", z.object({})),
    }),
    async (c) => {
      await service.delete(actor(c.req.raw.headers), c.req.valid("json").path);
      return c.json({ code: 0 as const, message: "ok" as const, data: {} }, 200);
    },
  );

  return router;
}

function createContentRoute() {
  return createRoute({
    method: "get",
    path: "/api/v1/objects/content/{path}",
    summary: "按路径获取私有对象",
    description: "验证对象所有权后，重定向到 Supabase Storage 的限时签名地址。",
    tags: ["对象存储"],
    security: [{ BearerAuth: [] }],
    request: { params: objectContentParamsSchema },
    responses: {
      302: {
        description: "重定向到对象内容",
        headers: {
          Location: {
            description: "Supabase Storage 限时签名地址",
            schema: { type: "string", format: "uri" },
          },
        },
      },
      400: jsonResponse("请求无效", errorSchema),
      401: jsonResponse("未认证", errorSchema),
      403: jsonResponse("无权访问对象", errorSchema),
      404: jsonResponse("对象不存在", errorSchema),
      503: jsonResponse("对象存储不可用", errorSchema),
    },
  });
}

function actor(headers: Headers): Actor {
  const userId = headers.get(internalHeaders.userId)?.trim();
  const adminId = headers.get(internalHeaders.adminId)?.trim();
  if (userId && adminId) throw ossErrors.forbidden;
  if (userId) return { id: userId, type: "user" };
  if (adminId) return { id: adminId, type: "admin" };
  throw ossErrors.authenticationRequired;
}

function successSchema<T extends z.ZodType>(name: string, data: T) {
  return z.object({ code: z.literal(0), message: z.literal("ok"), data }).openapi(name);
}

function jsonBody<T extends z.ZodType>(schema: T, description: string) {
  return { required: true, description, content: { "application/json": { schema } } };
}

function objectResponses<T extends z.ZodType>(
  status: 200 | 201,
  description: string,
  schemaName: string,
  data: T,
) {
  const success = successSchema(schemaName, data);
  return {
    [status]: { description, content: { "application/json": { schema: success } } },
    400: jsonResponse("请求无效", errorSchema),
    401: jsonResponse("未认证", errorSchema),
    403: jsonResponse("无权访问对象", errorSchema),
    404: jsonResponse("对象不存在", errorSchema),
    503: jsonResponse("对象存储不可用", errorSchema),
  };
}

function jsonResponse<T extends z.ZodType>(description: string, schema: T) {
  return { description, content: { "application/json": { schema } } };
}
