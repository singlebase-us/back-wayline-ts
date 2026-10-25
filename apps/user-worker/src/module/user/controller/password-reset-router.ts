import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  createErrorResponseSchema,
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import {
  forgotPasswordRequestSchema,
  forgotPasswordResponseSchema,
  resetPasswordRequestSchema,
  resetPasswordResponseSchema,
} from "../app/password-reset-dto";
import { userErrors } from "../domain/error";
import type { PasswordResetService } from "../service/password-reset-service";

export function createPasswordResetRouter(service?: PasswordResetService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw userErrors.invalidInput;
    },
  });
  const error = createErrorResponseSchema("PasswordResetErrorResponse");
  router.use("/api/v1/user/password/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    await next();
  });
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/password/forgot",
      summary: "申请密码重置邮件",
      tags: ["身份认证"],
      description:
        "匿名调用。未知邮箱、无密码账号及邮件投递失败均返回 accepted；现有密码账号受 60 秒冷却和 24 小时 5 次限流。",
      request: { body: jsonBody(forgotPasswordRequestSchema, "账号邮箱") },
      responses: {
        200: jsonResponse(
          "请求已受理",
          successSchema("ForgotPasswordSuccess", forgotPasswordResponseSchema),
        ),
        400: jsonResponse("请求不合法", error),
        409: jsonResponse("请求过于频繁（410015）", error),
        503: jsonResponse("重置邮件未配置（410016）", error),
      },
    }),
    async (c) => {
      if (!service) throw userErrors.passwordResetUnavailable;
      return c.json(successBody(await service.forgot(c.req.valid("json"))), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/password/reset",
      summary: "通过一次性链接设置新密码",
      tags: ["身份认证"],
      description:
        "匿名调用。token 有效期 30 分钟，成功后撤销原有 refresh 与现有 CLI session；不会自动登录。",
      request: { body: jsonBody(resetPasswordRequestSchema, "重置 token 和新密码") },
      responses: {
        200: jsonResponse(
          "密码已重置",
          successSchema("ResetPasswordSuccess", resetPasswordResponseSchema),
        ),
        400: jsonResponse("请求或密码不合法", error),
        401: jsonResponse("链接无效、过期或已使用（410017）", error),
        503: jsonResponse("重置服务未装配（410016）", error),
      },
    }),
    async (c) => {
      if (!service) throw userErrors.passwordResetUnavailable;
      return c.json(successBody(await service.reset(c.req.valid("json"))), 200);
    },
  );
  return router;
}
