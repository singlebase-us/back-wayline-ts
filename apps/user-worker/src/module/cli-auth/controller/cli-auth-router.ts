import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  ActorType,
  isTrustedCliRequest,
  resolveTrustedActor,
  resolveTrustedCliAuthorization,
} from "@wayline/common/identity";
import {
  createErrorResponseSchema,
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import {
  cliOAuthErrorResponseSchema,
  cliSessionResponseSchema,
  cliSessionRevokedResponseSchema,
  cliTokenRequestSchema,
  cliTokenResponseSchema,
  createDeviceAuthorizationRequestSchema,
  deviceAuthorizationDecisionRequestSchema,
  deviceAuthorizationDecisionResponseSchema,
  deviceAuthorizationResponseSchema,
  inspectDeviceAuthorizationRequestSchema,
  inspectedDeviceAuthorizationResponseSchema,
} from "../app/dto";
import { cliClient } from "../domain/cli-auth";
import { cliAuthErrors, DeviceTokenError } from "../domain/error";
import type { CliAuthUseCases } from "../service/cli-auth-service";
import { presentCliSession, presentCliToken } from "./cli-auth-http";

const errorSchema = createErrorResponseSchema("CliAuthErrorResponse");
const deviceAuthorizationSuccessSchema = successSchema(
  "CliDeviceAuthorizationSuccess",
  deviceAuthorizationResponseSchema,
);
const decisionSuccessSchema = successSchema(
  "CliDeviceAuthorizationDecisionSuccess",
  deviceAuthorizationDecisionResponseSchema,
);
const inspectedAuthorizationSuccessSchema = successSchema(
  "InspectedCliDeviceAuthorizationSuccess",
  inspectedDeviceAuthorizationResponseSchema,
);
const tokenSuccessSchema = successSchema("CliTokenSuccess", cliTokenResponseSchema);
const sessionSuccessSchema = successSchema("CliSessionSuccess", cliSessionResponseSchema);
const revokedSuccessSchema = successSchema(
  "CliSessionRevokedSuccess",
  cliSessionRevokedResponseSchema,
);

export function createCliAuthRouter(service: CliAuthUseCases): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result, c) {
      if (!result.success && new URL(c.req.url).pathname.endsWith("/api/v1/user/cli/token")) {
        return c.json({ error: "invalid_request" as const }, 400);
      }
      if (!result.success) throw cliAuthErrors.invalidRequest;
    },
  });

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/cli/device-authorizations/inspect",
      summary: "查看待确认的 CLI 设备授权",
      description: "激活页用 user code 查询客户端和设备信息，避免用户盲目批准。",
      tags: ["CLI 身份认证"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(inspectDeviceAuthorizationRequestSchema, "待检查的 user code") },
      responses: {
        200: jsonResponse("待确认的设备授权", inspectedAuthorizationSuccessSchema),
        400: jsonResponse("user code 无效、已处理或已过期", errorSchema),
        401: jsonResponse("未认证", errorSchema),
        403: jsonResponse("CLI Access JWT 不能批准设备", errorSchema),
      },
    }),
    async (c) => {
      const result = await service.inspectDeviceAuthorization(
        trustedBrowserUserId(c.req.raw),
        c.req.valid("json").userCode,
      );
      return c.json(
        successBody({
          client_id: result.clientId,
          device_name: result.deviceName,
          requested_at: result.requestedAt.toISOString(),
          expires_at: result.expiresAt.toISOString(),
        }),
        200,
      );
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/cli/device-authorizations",
      summary: "创建 CLI 设备授权",
      description: "为公开的 wayline-cli 客户端创建短期 device code 和 user code。",
      tags: ["CLI 身份认证"],
      request: { body: jsonBody(createDeviceAuthorizationRequestSchema, "CLI 授权请求") },
      responses: {
        201: jsonResponse("设备授权已创建", deviceAuthorizationSuccessSchema),
        400: jsonResponse("客户端不受支持", errorSchema),
      },
    }),
    async (c) => {
      const result = await service.createDeviceAuthorization(c.req.valid("json"));
      return c.json(
        successBody({
          device_code: result.deviceCode,
          user_code: result.userCode,
          verification_uri: result.verificationUri,
          verification_uri_complete: result.verificationUriComplete,
          expires_in: result.expiresIn,
          interval: result.interval,
        }),
        201,
      );
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/cli/device-authorizations/decision",
      summary: "批准或拒绝 CLI 设备授权",
      description: "要求当前 Hub User 身份；verification URI 不能绕过此明确决策。",
      tags: ["CLI 身份认证"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(deviceAuthorizationDecisionRequestSchema, "用户授权决策") },
      responses: {
        200: jsonResponse("授权决策已保存", decisionSuccessSchema),
        400: jsonResponse("user code 无效或已过期", errorSchema),
        401: jsonResponse("未认证", errorSchema),
        403: jsonResponse("CLI Access JWT 不能批准设备", errorSchema),
        409: jsonResponse("授权已经处理", errorSchema),
      },
    }),
    async (c) => {
      const request = c.req.valid("json");
      await service.decideDeviceAuthorization(
        trustedBrowserUserId(c.req.raw),
        request.userCode,
        request.decision,
      );
      return c.json(successBody({ decided: true as const }), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/cli/token",
      summary: "交换或刷新 CLI Token",
      description: "支持 RFC 8628 device_code grant 和轮换式 opaque refresh token。",
      tags: ["CLI 身份认证"],
      request: { body: jsonBody(cliTokenRequestSchema, "CLI Token 请求") },
      responses: {
        200: jsonResponse("Token 签发成功", tokenSuccessSchema),
        400: jsonResponse("OAuth 授权尚未完成或授权无效", cliOAuthErrorResponseSchema),
      },
    }),
    async (c) => {
      const request = c.req.valid("json");
      try {
        const result =
          request.grantType === "refresh_token"
            ? await service.refresh(request)
            : await service.exchangeDeviceCode(request);
        return c.json(successBody(presentCliToken(result)), 200);
      } catch (error) {
        if (error instanceof DeviceTokenError) {
          return c.json({ error: error.oauthCode }, 400);
        }
        throw error;
      }
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/user/cli/session",
      summary: "获取当前 CLI Session",
      tags: ["CLI 身份认证"],
      security: [{ BearerAuth: [] }],
      responses: {
        200: jsonResponse("当前 CLI Session", sessionSuccessSchema),
        401: jsonResponse("缺少 CLI 授权上下文", errorSchema),
        404: jsonResponse("Session 不存在", errorSchema),
      },
    }),
    async (c) => {
      const context = trustedCliContext(c.req.raw);
      const session = await service.getSession(context.userId, context.sessionId, context.clientId);
      return c.json(successBody(presentCliSession(session)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/user/cli/session",
      summary: "撤销当前 CLI Session",
      description: "已签发的短期 Access JWT 在到期前仍可能有效。",
      tags: ["CLI 身份认证"],
      security: [{ BearerAuth: [] }],
      responses: {
        200: jsonResponse("CLI Session 已撤销", revokedSuccessSchema),
        401: jsonResponse("缺少 CLI 授权上下文", errorSchema),
        404: jsonResponse("Session 不存在", errorSchema),
      },
    }),
    async (c) => {
      const context = trustedCliContext(c.req.raw);
      await service.revokeSession(context.userId, context.sessionId, context.clientId);
      return c.json(successBody({ revoked: true as const }), 200);
    },
  );

  return router;
}

function trustedCliContext(request: Request): {
  userId: string;
  clientId: string;
  sessionId: string;
} {
  const actor = resolveTrustedActor(request.headers, ActorType.HubUser, { allowCli: true });
  const cli = resolveTrustedCliAuthorization(request.headers);
  if (!actor.success || !cli || cli.clientId !== cliClient.id) throw cliAuthErrors.unauthorized;
  return { userId: actor.actor.id, clientId: cli.clientId, sessionId: cli.sessionId };
}

function trustedBrowserUserId(request: Request): string {
  // 显式放行再判断，保留「CLI 凭据调用浏览器端接口」返回 403 而不是 401 的语义。
  const actor = resolveTrustedActor(request.headers, ActorType.HubUser, { allowCli: true });
  if (!actor.success) throw cliAuthErrors.unauthorized;
  if (isTrustedCliRequest(request.headers)) throw cliAuthErrors.forbidden;
  return actor.actor.id;
}
