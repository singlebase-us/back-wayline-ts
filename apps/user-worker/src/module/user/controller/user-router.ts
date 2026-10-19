import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { internalHeaders } from "@wayline/contracts";
import type { JwksProvider } from "../app/dto";
import { userErrors } from "../domain/error";
import { passwordLength } from "../domain/password-validator";
import type { UserService } from "../service/user-service";

const registerSchema = z
  .object({
    username: z.string().openapi({ example: "Alice" }),
    email: z.string().openapi({ example: "alice@example.com" }),
    password: z
      .string()
      .min(passwordLength.min)
      .max(passwordLength.max)
      .openapi({ example: "correct-horse-battery-staple" }),
  })
  .openapi("RegisterHubUserRequest");

const loginSchema = z
  .object({
    email: z.string().openapi({ example: "alice@example.com" }),
    password: z.string().openapi({ example: "correct-horse-battery-staple" }),
  })
  .openapi("LoginRequest");

const createAdminSchema = z
  .object({
    username: z.string().openapi({ example: "Operator" }),
    email: z.string().openapi({ example: "operator@wayline.example" }),
    password: z
      .string()
      .min(passwordLength.min)
      .max(passwordLength.max)
      .openapi({ example: "correct-horse-battery-staple" }),
  })
  .openapi("CreateAdminUserRequest");

const userSchema = z
  .object({
    id: z.uuid(),
    username: z.string(),
    email: z.string(),
  })
  .openapi("UserResponse");

const authSchema = z
  .object({
    access_token: z.string(),
    token_type: z.literal("Bearer"),
    expires_in: z.number().int().positive().openapi({ example: 3600 }),
    user: userSchema,
  })
  .openapi("AuthResponse");

const authSuccessSchema = successSchema("AuthSuccess", authSchema);
const userSuccessSchema = successSchema("UserSuccess", userSchema);
const errorSchema = z
  .object({ code: z.number().int(), message: z.string() })
  .openapi("ErrorResponse");

const jwksSchema = z
  .object({
    keys: z.array(
      z.object({
        kty: z.string(),
        kid: z.string(),
        use: z.string().optional(),
        alg: z.string().optional(),
        n: z.string().optional(),
        e: z.string().optional(),
      }),
    ),
  })
  .openapi("JWKS");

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
      method: "get",
      path: "/.well-known/jwks.json",
      summary: "获取 JWT 公钥集",
      tags: ["身份认证"],
      responses: { 200: jsonResponse("JSON Web Key Set", jwksSchema) },
    }),
    async (c) => c.json(await dependencies.jwks.jwks(), 200),
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/register",
      summary: "注册 Hub 用户",
      tags: ["身份认证"],
      request: { body: jsonBody(registerSchema, "注册信息") },
      responses: {
        201: jsonResponse("注册成功", authSuccessSchema),
        409: jsonResponse("邮箱已注册", errorSchema),
      },
    }),
    async (c) => {
      const data = await dependencies.service.registerHubUser(
        c.req.valid("json"),
        clientIp(c.req.raw),
      );
      return c.json({ code: 0 as const, message: "ok" as const, data }, 201);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/user/login",
      summary: "Hub 用户登录",
      tags: ["身份认证"],
      request: { body: jsonBody(loginSchema, "登录信息") },
      responses: loginResponses(),
    }),
    async (c) => {
      const data = await dependencies.service.loginHubUser(
        c.req.valid("json"),
        clientIp(c.req.raw),
      );
      return c.json({ code: 0 as const, message: "ok" as const, data }, 200);
    },
  );
  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/login",
      summary: "管理员登录",
      description: "管理员账号只能通过受控的内部流程创建，不提供公开注册接口。",
      tags: ["身份认证"],
      request: { body: jsonBody(loginSchema, "登录信息") },
      responses: loginResponses(),
    }),
    async (c) => {
      const data = await dependencies.service.loginAdminUser(
        c.req.valid("json"),
        clientIp(c.req.raw),
      );
      return c.json({ code: 0 as const, message: "ok" as const, data }, 200);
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
      request: { body: jsonBody(createAdminSchema, "管理员账号信息") },
      responses: {
        201: jsonResponse("创建成功", userSuccessSchema),
        401: jsonResponse("未认证", errorSchema),
        403: jsonResponse("管理员已禁用", errorSchema),
        409: jsonResponse("邮箱已存在", errorSchema),
      },
    }),
    async (c) => {
      const data = await dependencies.service.createAdminUserByAdmin(
        c.req.header(internalHeaders.adminId) ?? "",
        c.req.valid("json"),
      );
      return c.json({ code: 0 as const, message: "ok" as const, data }, 201);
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
        403: jsonResponse("用户已禁用", errorSchema),
      },
    }),
    async (c) => {
      const data = await dependencies.service.getHubUser(
        c.req.header(internalHeaders.userId) ?? "",
      );
      return c.json({ code: 0 as const, message: "ok" as const, data }, 200);
    },
  );
  return router;
}

function successSchema<T extends z.ZodType>(name: string, data: T) {
  return z.object({ code: z.literal(0), message: z.literal("ok"), data }).openapi(name);
}

function jsonBody<T extends z.ZodType>(schema: T, description: string) {
  return {
    required: true,
    description,
    content: { "application/json": { schema } },
  };
}

function jsonResponse<T extends z.ZodType>(description: string, schema: T) {
  return { description, content: { "application/json": { schema } } };
}

function loginResponses() {
  return {
    200: jsonResponse("登录成功", authSuccessSchema),
    401: jsonResponse("邮箱或密码错误", errorSchema),
    403: jsonResponse("用户已禁用", errorSchema),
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
