import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import {
  agentPromptPathSchema,
  agentPromptSchema,
  agentPromptVersionPathSchema,
  createAgentPromptRequestSchema,
  deletedAgentPromptSchema,
  rollbackAgentPromptRequestSchema,
  updateAgentPromptRequestSchema,
} from "../app/dto";
import { agentPromptErrors } from "../domain/error";
import type { AgentPromptService } from "../service/agent-prompt-service";
import { presentAgentPrompt } from "./agent-prompt-http";

const promptSuccess = successSchema("AgentPromptSuccess", agentPromptSchema);
const promptListSuccess = successSchema("AgentPromptListSuccess", z.array(agentPromptSchema));
const deletedSuccess = successSchema("AgentPromptDeletedSuccess", deletedAgentPromptSchema);
const commonErrors = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("提示词不存在", errorResponseSchema),
  409: jsonResponse("提示词 key 已存在", errorResponseSchema),
} as const;

export function createAdminAgentPromptRouter(service: AgentPromptService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw agentPromptErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/agent-prompts",
      summary: "创建 Agent 提示词",
      tags: ["Agent 提示词"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(createAgentPromptRequestSchema, "提示词") },
      responses: { 201: jsonResponse("创建成功", promptSuccess), ...commonErrors },
    }),
    async (c) => {
      const prompt = await service.create(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("json"),
      );
      return c.json(successBody(presentAgentPrompt(prompt)), 201);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/agent-prompts",
      summary: "列出当前 Agent 提示词",
      tags: ["Agent 提示词"],
      security: [{ BearerAuth: [] }],
      responses: { 200: jsonResponse("提示词列表", promptListSuccess), ...commonErrors },
    }),
    async (c) => {
      const prompts = await service.list(actorFromRequest(c.req.raw, ActorType.AdminUser));
      return c.json(successBody(prompts.map(presentAgentPrompt)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/agent-prompts/{key}",
      summary: "获取当前 Agent 提示词",
      tags: ["Agent 提示词"],
      security: [{ BearerAuth: [] }],
      request: { params: agentPromptPathSchema },
      responses: { 200: jsonResponse("当前提示词", promptSuccess), ...commonErrors },
    }),
    async (c) => {
      const prompt = await service.getLatest(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").key,
      );
      return c.json(successBody(presentAgentPrompt(prompt)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/agent-prompts/{key}/versions",
      summary: "列出 Agent 提示词版本",
      tags: ["Agent 提示词"],
      security: [{ BearerAuth: [] }],
      request: { params: agentPromptPathSchema },
      responses: { 200: jsonResponse("提示词版本", promptListSuccess), ...commonErrors },
    }),
    async (c) => {
      const prompts = await service.listVersions(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").key,
      );
      return c.json(successBody(prompts.map(presentAgentPrompt)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/agent-prompts/{key}/versions/{version}",
      summary: "获取 Agent 提示词版本",
      tags: ["Agent 提示词"],
      security: [{ BearerAuth: [] }],
      request: { params: agentPromptVersionPathSchema },
      responses: { 200: jsonResponse("提示词版本", promptSuccess), ...commonErrors },
    }),
    async (c) => {
      const { key, version } = c.req.valid("param");
      const prompt = await service.getVersion(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        key,
        version,
      );
      return c.json(successBody(presentAgentPrompt(prompt)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/agent-prompts/{key}",
      summary: "追加 Agent 提示词版本",
      description: "提示词不可原地覆盖；修改会创建新的当前版本。",
      tags: ["Agent 提示词"],
      security: [{ BearerAuth: [] }],
      request: {
        params: agentPromptPathSchema,
        body: jsonBody(updateAgentPromptRequestSchema, "新的提示词内容"),
      },
      responses: { 200: jsonResponse("修改成功", promptSuccess), ...commonErrors },
    }),
    async (c) => {
      const prompt = await service.update(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").key,
        c.req.valid("json"),
      );
      return c.json(successBody(presentAgentPrompt(prompt)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/agent-prompts/{key}/rollback",
      summary: "回滚 Agent 提示词",
      description: "复制目标版本内容并创建新的当前版本。",
      tags: ["Agent 提示词"],
      security: [{ BearerAuth: [] }],
      request: {
        params: agentPromptPathSchema,
        body: jsonBody(rollbackAgentPromptRequestSchema, "目标版本"),
      },
      responses: { 201: jsonResponse("回滚成功", promptSuccess), ...commonErrors },
    }),
    async (c) => {
      const prompt = await service.rollback(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").key,
        c.req.valid("json"),
      );
      return c.json(successBody(presentAgentPrompt(prompt)), 201);
    },
  );

  router.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/admin/agent-prompts/{key}",
      summary: "软删除 Agent 提示词",
      tags: ["Agent 提示词"],
      security: [{ BearerAuth: [] }],
      request: { params: agentPromptPathSchema },
      responses: { 200: jsonResponse("删除成功", deletedSuccess), ...commonErrors },
    }),
    async (c) => {
      const result = await service.delete(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").key,
      );
      return c.json(successBody(result), 200);
    },
  );

  return router;
}
