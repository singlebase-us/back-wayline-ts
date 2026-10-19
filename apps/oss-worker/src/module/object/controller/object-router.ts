import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { internalHeaders } from "@wayline/contracts";
import type { MiddlewareHandler } from "hono";
import {
  createDownloadRequestSchema,
  createUploadRequestSchema,
  deleteObjectRequestSchema,
  downloadResponseSchema,
  objectMetadataResponseSchema,
  objectPathSchema,
  objectQuerySchema,
  uploadResponseSchema,
  uploadedObjectResponseSchema,
  uploadObjectFormSchema,
} from "../app/dto";
import { ossErrors } from "../domain/error";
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

export function createObjectRouter(service: ObjectService, internalApiKey: string): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw ossErrors.invalidInput;
    },
  });
  const requireInternalApiKey = internalApiKeyMiddleware(internalApiKey);

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/objects",
      summary: "上传对象内容",
      description: "内部业务服务上传二进制内容；可通过 compress_image=true 请求图片压缩。",
      tags: ["对象存储"],
      security: [{ InternalApiKey: [] }],
      middleware: [requireInternalApiKey],
      request: {
        body: {
          required: true,
          description: "对象内容及存储参数",
          content: { "multipart/form-data": { schema: uploadObjectFormSchema } },
        },
      },
      responses: internalObjectResponses(
        201,
        "对象上传成功",
        "ObjectUploadSuccess",
        uploadedObjectResponseSchema,
      ),
    }),
    async (c) => {
      const request = c.req.valid("form");
      const data = await service.uploadObject({
        businessCode: request.businessCode,
        ...(request.objectName === undefined ? {} : { objectName: request.objectName }),
        compressImage: request.compressImage,
        upsert: request.upsert,
        filename: request.file.name,
        contentType: request.file.type,
        bytes: new Uint8Array(await request.file.arrayBuffer()),
      });
      return c.json({ code: 0 as const, message: "ok" as const, data }, 201);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/objects/upload-url",
      summary: "创建一次性对象上传 URL",
      description:
        "内部业务服务申请上传地址；对象路径由 OSS 生成，客户端使用 PUT 直接上传到 Supabase Storage。",
      tags: ["对象存储"],
      security: [{ InternalApiKey: [] }],
      middleware: [requireInternalApiKey],
      request: { body: jsonBody(createUploadRequestSchema, "上传对象信息") },
      responses: internalObjectResponses(
        201,
        "上传 URL 创建成功",
        "UploadSuccess",
        uploadResponseSchema,
      ),
    }),
    async (c) => {
      const data = await service.createUpload(c.req.valid("json"));
      return c.json({ code: 0 as const, message: "ok" as const, data }, 201);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/objects/download-url",
      summary: "创建私有对象下载 URL",
      tags: ["对象存储"],
      request: { body: jsonBody(createDownloadRequestSchema, "对象路径和有效期") },
      responses: objectResponses(
        200,
        "下载 URL 创建成功",
        "DownloadSuccess",
        downloadResponseSchema,
      ),
    }),
    async (c) => {
      const data = await service.createDownload(c.req.valid("json"));
      return c.json({ code: 0 as const, message: "ok" as const, data }, 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/objects/metadata",
      summary: "读取对象元数据",
      tags: ["对象存储"],
      request: { query: objectQuerySchema },
      responses: objectResponses(
        200,
        "对象元数据",
        "ObjectMetadataSuccess",
        objectMetadataResponseSchema,
      ),
    }),
    async (c) => {
      const data = await service.metadata(c.req.valid("query").path);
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
      const download = await service.createDownload({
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
      summary: "删除对象",
      tags: ["对象存储"],
      security: [{ InternalApiKey: [] }],
      middleware: [requireInternalApiKey],
      request: { body: jsonBody(deleteObjectRequestSchema, "待删除对象路径") },
      responses: internalObjectResponses(200, "对象已删除", "DeleteObjectSuccess", z.object({})),
    }),
    async (c) => {
      await service.delete(c.req.valid("json").path);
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
    description: "按对象路径重定向到 Supabase Storage 的限时签名地址。",
    tags: ["对象存储"],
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
      404: jsonResponse("对象不存在", errorSchema),
      503: jsonResponse("对象存储不可用", errorSchema),
    },
  });
}

function successSchema<T extends z.ZodType>(name: string, data: T) {
  return z.object({ code: z.literal(0), message: z.literal("ok"), data }).openapi(name);
}

function jsonBody<T extends z.ZodType>(schema: T, description: string) {
  return { required: true, description, content: { "application/json": { schema } } };
}

function objectResponses<Status extends 200 | 201, T extends z.ZodType>(
  status: Status,
  description: string,
  schemaName: string,
  data: T,
) {
  const success = successSchema(schemaName, data);
  return {
    [status]: { description, content: { "application/json": { schema: success } } },
    400: jsonResponse("请求无效", errorSchema),
    404: jsonResponse("对象不存在", errorSchema),
    503: jsonResponse("对象存储不可用", errorSchema),
  };
}

function internalObjectResponses<Status extends 200 | 201, T extends z.ZodType>(
  status: Status,
  description: string,
  schemaName: string,
  data: T,
) {
  const success = successSchema(schemaName, data);
  return {
    [status]: { description, content: { "application/json": { schema: success } } },
    400: jsonResponse("请求无效", errorSchema),
    401: jsonResponse("内部 API Key 无效", errorSchema),
    404: jsonResponse("对象不存在", errorSchema),
    503: jsonResponse("对象存储不可用", errorSchema),
  };
}

function jsonResponse<T extends z.ZodType>(description: string, schema: T) {
  return { description, content: { "application/json": { schema } } };
}

function internalApiKeyMiddleware(expected: string): MiddlewareHandler {
  return async (c, next) => {
    const supplied = c.req.header(internalHeaders.apiKey);
    if (!supplied || !(await secureEqual(supplied, expected))) {
      throw ossErrors.invalidInternalApiKey;
    }
    await next();
  };
}

async function secureEqual(left: string, right: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [leftDigest, rightDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right)),
  ]);
  const leftBytes = new Uint8Array(leftDigest);
  const rightBytes = new Uint8Array(rightDigest);
  let difference = 0;
  for (let index = 0; index < leftBytes.length; index += 1) {
    difference |= leftBytes[index]! ^ rightBytes[index]!;
  }
  return difference === 0;
}
