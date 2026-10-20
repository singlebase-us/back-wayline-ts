import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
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
  agentAnalysisResultPathSchema,
  agentAnalysisResultSchema,
  createAgentAnalysisResultRequestSchema,
  deletedAgentAnalysisResultSchema,
  listAgentAnalysisResultsQuerySchema,
  updateAgentAnalysisResultRequestSchema,
} from "../app/dto";
import { agentAnalysisResultErrors } from "../domain/error";
import type { AgentAnalysisResultService } from "../service/agent-analysis-result-service";
import { presentAgentAnalysisResult } from "./agent-analysis-result-http";

const resultSuccess = successSchema("AgentAnalysisResultSuccess", agentAnalysisResultSchema);
const resultPageSuccess = pageSchema("AgentAnalysisResultPageSuccess", agentAnalysisResultSchema);
const deletedSuccess = successSchema(
  "AgentAnalysisResultDeletedSuccess",
  deletedAgentAnalysisResultSchema,
);
const commonErrors = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("分析结果不存在", errorResponseSchema),
} as const;

export function createAdminAgentAnalysisResultRouter(
  service: AgentAnalysisResultService,
): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw agentAnalysisResultErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/agent-analysis-results",
      summary: "创建 Agent 分析结果",
      tags: ["Agent 分析结果"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(createAgentAnalysisResultRequestSchema, "分析结果") },
      responses: { 201: jsonResponse("创建成功", resultSuccess), ...commonErrors },
    }),
    async (c) => {
      const result = await service.create(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("json"),
      );
      return c.json(successBody(presentAgentAnalysisResult(result)), 201);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/agent-analysis-results",
      summary: "分页列出 Agent 分析结果",
      tags: ["Agent 分析结果"],
      security: [{ BearerAuth: [] }],
      request: { query: listAgentAnalysisResultsQuerySchema },
      responses: { 200: jsonResponse("分析结果列表", resultPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const page = await service.list(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentAgentAnalysisResult), page.nextCursor), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/agent-analysis-results/{id}",
      summary: "获取 Agent 分析结果",
      tags: ["Agent 分析结果"],
      security: [{ BearerAuth: [] }],
      request: { params: agentAnalysisResultPathSchema },
      responses: { 200: jsonResponse("分析结果", resultSuccess), ...commonErrors },
    }),
    async (c) => {
      const result = await service.get(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(presentAgentAnalysisResult(result)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/agent-analysis-results/{id}",
      summary: "修改 Agent 分析输出",
      description: "只修改用户消息和图结果；输入及关联上下文保持不变。",
      tags: ["Agent 分析结果"],
      security: [{ BearerAuth: [] }],
      request: {
        params: agentAnalysisResultPathSchema,
        body: jsonBody(updateAgentAnalysisResultRequestSchema, "分析输出变更"),
      },
      responses: { 200: jsonResponse("修改成功", resultSuccess), ...commonErrors },
    }),
    async (c) => {
      const result = await service.update(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("json"),
      );
      return c.json(successBody(presentAgentAnalysisResult(result)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/admin/agent-analysis-results/{id}",
      summary: "软删除 Agent 分析结果",
      tags: ["Agent 分析结果"],
      security: [{ BearerAuth: [] }],
      request: { params: agentAnalysisResultPathSchema },
      responses: { 200: jsonResponse("删除成功", deletedSuccess), ...commonErrors },
    }),
    async (c) => {
      const result = await service.delete(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(result), 200);
    },
  );

  return router;
}
