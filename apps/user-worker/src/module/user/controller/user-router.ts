import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  type ActorContext,
  ActorType,
  resolveTrustedActor,
  TrustedActorFailure,
} from "@wayline/common/identity";
import {
  createErrorResponseSchema,
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import {
  avatarUploadResponseSchema,
  authResponseSchema,
  createAdminUserRequestSchema,
  githubOAuthRequestSchema,
  googleOAuthRequestSchema,
  jwksResponseSchema,
  loginRequestSchema,
  logoutResponseSchema,
  refreshTokenRequestSchema,
  refreshTokenResponseSchema,
  registerHubUserRequestSchema,
  setAvatarRequestSchema,
  setContactInfoRequestSchema,
  uploadAvatarFormSchema,
  updateCurrentHubUserRequestSchema,
  userResponseSchema,
  type JwksProvider,
} from "../app/dto";
import { userErrors } from "../domain/error";
import type { UserService } from "../service/user-service";
import {
  presentAuthentication,
  presentAvatarUpload,
  presentRefreshAuthentication,
  presentUser,
} from "./user-http";

const authSuccessSchema = successSchema("AuthSuccess", authResponseSchema);
const refreshTokenSuccessSchema = successSchema("RefreshTokenSuccess", refreshTokenResponseSchema);
const userSuccessSchema = successSchema("UserSuccess", userResponseSchema);
const avatarUploadSuccessSchema = successSchema("AvatarUploadSuccess", avatarUploadResponseSchema);
const logoutSuccessSchema = successSchema("LogoutSuccess", logoutResponseSchema);
const errorSchema = createErrorResponseSchema("ErrorResponse");

export function createUserRouter(dependencies: {
  service: UserService;
  jwks: JwksProvider;
}): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw userErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/logout",
      summary: "Hub 用户注销",
      description: "撤销当前 Hub 用户提交的 Refresh JWT；已签发的短期 Access JWT 仍在到期前有效。",
      tags: ["身份认证"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(refreshTokenRequestSchema, "待撤销的刷新令牌") },
      responses: {
        200: jsonResponse("注销成功", logoutSuccessSchema),
        401: jsonResponse("未认证或刷新令牌无效", errorSchema),
        403: jsonResponse("身份类型无权访问", errorSchema),
      },
    }),
    async (c) => {
      await dependencies.service.logoutHubUser(
        actorFromRequest(c.req.raw, ActorType.HubUser).id,
        c.req.valid("json"),
      );
      return c.json(successBody({ revoked: true as const }), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "get",
      path: "/.well-known/jwks.json",
      summary: "获取 JWT 公钥集",
      tags: ["身份认证"],
      responses: { 200: jsonResponse("JSON Web Key Set", jwksResponseSchema) },
    }),
    async (c) => c.json(await dependencies.jwks.jwks(), 200),
  );
  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/user/me",
      summary: "更新当前 Hub 用户昵称",
      description: "只允许当前 Hub User 更新自己的 username。",
      tags: ["Hub 用户"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(updateCurrentHubUserRequestSchema, "新昵称") },
      responses: {
        200: jsonResponse("昵称更新成功", userSuccessSchema),
        400: jsonResponse("昵称格式不合法", errorSchema),
        401: jsonResponse("未认证", errorSchema),
        403: jsonResponse("身份类型无权访问或用户已禁用", errorSchema),
      },
    }),
    async (c) => {
      const data = await dependencies.service.updateCurrentHubUser(
        actorFromRequest(c.req.raw, ActorType.HubUser).id,
        c.req.valid("json"),
      );
      return c.json(successBody(presentUser(data)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/logout",
      summary: "管理员注销",
      description: "撤销当前管理员提交的 Refresh JWT；已签发的短期 Access JWT 仍在到期前有效。",
      tags: ["身份认证"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(refreshTokenRequestSchema, "待撤销的刷新令牌") },
      responses: {
        200: jsonResponse("注销成功", logoutSuccessSchema),
        401: jsonResponse("未认证或刷新令牌无效", errorSchema),
        403: jsonResponse("身份类型无权访问", errorSchema),
      },
    }),
    async (c) => {
      await dependencies.service.logoutAdminUser(
        actorFromRequest(c.req.raw, ActorType.AdminUser).id,
        c.req.valid("json"),
      );
      return c.json(successBody({ revoked: true as const }), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/oauth/google",
      summary: "使用 Google 登录 Hub 用户",
      description: "验证 Google Identity Services ID Token，并签发 Wayline JWT。",
      tags: ["身份认证"],
      request: { body: jsonBody(googleOAuthRequestSchema, "Google ID Token") },
      responses: oauthLoginResponses(),
    }),
    async (c) => {
      const data = await dependencies.service.loginHubUserWithGoogle(
        c.req.valid("json"),
        clientIp(c.req.raw),
      );
      return c.json(successBody(presentAuthentication(data)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/oauth/github",
      summary: "使用 GitHub 登录 Hub 用户",
      description:
        "使用授权码和 PKCE verifier 换取 GitHub 身份；客户端必须验证 state 并申请 user:email scope。",
      tags: ["身份认证"],
      request: { body: jsonBody(githubOAuthRequestSchema, "GitHub OAuth 授权结果") },
      responses: oauthLoginResponses(),
    }),
    async (c) => {
      const data = await dependencies.service.loginHubUserWithGitHub(
        c.req.valid("json"),
        clientIp(c.req.raw),
      );
      return c.json(successBody(presentAuthentication(data)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/register",
      summary: "注册 Hub 用户",
      description:
        "服务端配置了 USER_REGISTRATION_INVITE_CODES 时，必须携带其中之一作为 invite_code。",
      tags: ["身份认证"],
      request: { body: jsonBody(registerHubUserRequestSchema, "注册信息") },
      responses: {
        201: jsonResponse("注册成功", authSuccessSchema),
        403: jsonResponse("邀请码缺失或无效", errorSchema),
        409: jsonResponse("邮箱已注册", errorSchema),
      },
    }),
    async (c) => {
      const data = await dependencies.service.registerHubUser(
        c.req.valid("json"),
        clientIp(c.req.raw),
      );
      return c.json(successBody(presentAuthentication(data)), 201);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/token/refresh",
      summary: "刷新 Hub 用户访问令牌",
      description: "使用 Hub User Refresh JWT 换取新的 Access JWT；Refresh JWT 不会轮换。",
      tags: ["身份认证"],
      request: { body: jsonBody(refreshTokenRequestSchema, "刷新令牌") },
      responses: refreshTokenResponses(),
    }),
    async (c) => {
      const data = await dependencies.service.refreshHubUserToken(c.req.valid("json"));
      return c.json(successBody(presentRefreshAuthentication(data)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/login",
      summary: "Hub 用户登录",
      tags: ["身份认证"],
      request: { body: jsonBody(loginRequestSchema, "登录信息") },
      responses: loginResponses(),
    }),
    async (c) => {
      const data = await dependencies.service.loginHubUser(
        c.req.valid("json"),
        clientIp(c.req.raw),
      );
      return c.json(successBody(presentAuthentication(data)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/token/refresh",
      summary: "刷新管理员访问令牌",
      description: "使用 Admin User Refresh JWT 换取新的 Access JWT；Refresh JWT 不会轮换。",
      tags: ["身份认证"],
      request: { body: jsonBody(refreshTokenRequestSchema, "刷新令牌") },
      responses: refreshTokenResponses(),
    }),
    async (c) => {
      const data = await dependencies.service.refreshAdminUserToken(c.req.valid("json"));
      return c.json(successBody(presentRefreshAuthentication(data)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/login",
      summary: "管理员登录",
      description: "管理员账号只能通过受控的内部流程创建，不提供公开注册接口。",
      tags: ["身份认证"],
      request: { body: jsonBody(loginRequestSchema, "登录信息") },
      responses: loginResponses(),
    }),
    async (c) => {
      const data = await dependencies.service.loginAdminUser(
        c.req.valid("json"),
        clientIp(c.req.raw),
      );
      return c.json(successBody(presentAuthentication(data)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/users",
      summary: "创建管理员账号",
      description: "仅允许已认证且状态为 active 的管理员创建其他管理员账号。",
      tags: ["管理员"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(createAdminUserRequestSchema, "管理员账号信息") },
      responses: {
        201: jsonResponse("创建成功", userSuccessSchema),
        401: jsonResponse("未认证", errorSchema),
        403: jsonResponse("身份类型无权访问或管理员已禁用", errorSchema),
        409: jsonResponse("邮箱已存在", errorSchema),
      },
    }),
    async (c) => {
      const data = await dependencies.service.createAdminUserByAdmin(
        actorFromRequest(c.req.raw, ActorType.AdminUser).id,
        c.req.valid("json"),
      );
      return c.json(successBody(presentUser(data)), 201);
    },
  );
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/user/me",
      summary: "获取当前 Hub 用户基本信息",
      description: "只接受 Gateway 注入的可信 X-User-ID；Admin 身份不能访问此接口。",
      tags: ["Hub 用户"],
      security: [{ BearerAuth: [] }],
      responses: {
        200: jsonResponse("当前用户", userSuccessSchema),
        401: jsonResponse("未认证", errorSchema),
        403: jsonResponse("身份类型无权访问或用户已禁用", errorSchema),
      },
    }),
    async (c) => {
      const data = await dependencies.service.getHubUser(
        actorFromRequest(c.req.raw, ActorType.HubUser).id,
      );
      return c.json(successBody(presentUser(data)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/contact",
      summary: "更新当前用户联系方式",
      description:
        "完整替换 Hub User 的联系方式 JSON；键可扩展，phone 必须使用 E.164 国际号码，空对象表示清空。",
      tags: ["Hub 用户"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(setContactInfoRequestSchema, "新的联系方式") },
      responses: {
        200: jsonResponse("联系方式更新成功", userSuccessSchema),
        400: jsonResponse("联系方式格式不合法", errorSchema),
        401: jsonResponse("未认证", errorSchema),
        403: jsonResponse("身份类型无权访问或用户已禁用", errorSchema),
      },
    }),
    async (c) => {
      const data = await dependencies.service.setContactInfo(
        actorFromRequest(c.req.raw, ActorType.HubUser).id,
        c.req.valid("json"),
      );
      return c.json(successBody(presentUser(data)), 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/avatar",
      summary: "上传头像文件",
      description: "接收图片二进制并通过内部 OSS Worker 压缩、存储；本接口不修改当前头像。",
      tags: ["Hub 用户"],
      security: [{ BearerAuth: [] }],
      request: {
        body: {
          required: true,
          description: "头像图片，支持 JPEG、PNG 和 WebP，最大 10 MiB",
          content: { "multipart/form-data": { schema: uploadAvatarFormSchema } },
        },
      },
      responses: {
        201: jsonResponse("头像上传成功", avatarUploadSuccessSchema),
        400: jsonResponse("图片格式或大小不合法", errorSchema),
        401: jsonResponse("未认证", errorSchema),
        403: jsonResponse("身份类型无权访问或用户已禁用", errorSchema),
        503: jsonResponse("头像存储不可用", errorSchema),
      },
    }),
    async (c) => {
      const { file } = c.req.valid("form");
      const data = await dependencies.service.uploadAvatar(
        actorFromRequest(c.req.raw, ActorType.HubUser).id,
        {
          filename: file.name,
          contentType: file.type,
          bytes: new Uint8Array(await file.arrayBuffer()),
        },
      );
      return c.json(successBody(presentAvatarUpload(data)), 201);
    },
  );
  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/user/avatar",
      summary: "设置当前用户头像",
      description: "验证头像对象属于当前 Hub User 且已存在后，只保存 OSS object path。",
      tags: ["Hub 用户"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(setAvatarRequestSchema, "待设置的头像 OSS path") },
      responses: {
        200: jsonResponse("头像设置成功", userSuccessSchema),
        400: jsonResponse("URI 不合法或头像对象不存在", errorSchema),
        401: jsonResponse("未认证", errorSchema),
        403: jsonResponse("身份类型无权访问或用户已禁用", errorSchema),
        503: jsonResponse("头像存储不可用", errorSchema),
      },
    }),
    async (c) => {
      const data = await dependencies.service.setAvatar(
        actorFromRequest(c.req.raw, ActorType.HubUser).id,
        c.req.valid("json"),
      );
      return c.json(successBody(presentUser(data)), 200);
    },
  );
  return router;
}

export function actorFromRequest(request: Request, expectedType: ActorType): ActorContext {
  const result = resolveTrustedActor(request.headers, expectedType);
  if (result.success) return result.actor;
  if (
    result.failure === TrustedActorFailure.ConflictingHeaders ||
    result.failure === TrustedActorFailure.UnexpectedType ||
    result.failure === TrustedActorFailure.CliNotAllowed
  ) {
    throw userErrors.actorForbidden;
  }
  throw userErrors.unauthorized;
}

function loginResponses() {
  return {
    200: jsonResponse("登录成功", authSuccessSchema),
    401: jsonResponse("邮箱或密码错误", errorSchema),
    403: jsonResponse("用户已禁用", errorSchema),
  };
}

function refreshTokenResponses() {
  return {
    200: jsonResponse("刷新成功", refreshTokenSuccessSchema),
    401: jsonResponse("刷新令牌无效", errorSchema),
  };
}

function oauthLoginResponses() {
  return {
    200: jsonResponse("登录成功", authSuccessSchema),
    401: jsonResponse("OAuth 凭据无效", errorSchema),
    403: jsonResponse("用户已禁用或缺少已验证邮箱", errorSchema),
    503: jsonResponse("OAuth 提供商暂时不可用", errorSchema),
  };
}

const ipSchema = z.union([z.ipv4(), z.ipv6()]);

function clientIp(request: Request): string {
  const candidates = [
    request.headers.get("CF-Connecting-IP")?.trim(),
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim(),
  ];
  return candidates.find((candidate) => ipSchema.safeParse(candidate).success) ?? "";
}
