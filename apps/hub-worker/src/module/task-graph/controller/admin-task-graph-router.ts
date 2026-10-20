import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import {
  graphDocumentSchema,
  graphMutationPathSchema,
  graphMutationPreviewSchema,
  graphMutationRequestSchema,
  graphMutationResultSchema,
  graphPathSchema,
  taskGraphDraftDeleteResultSchema,
  taskGraphDraftPreviewSchema,
  taskGraphDraftSchema,
} from "../app/dto";
import { taskGraphErrors } from "../domain/error";
import type { GraphMutationService } from "../service/graph-mutation-service";

const graphSuccess = successSchema("AdminTaskGraphSuccess", graphDocumentSchema);
const mutationPreviewSuccess = successSchema(
  "TaskGraphMutationPreviewSuccess",
  graphMutationPreviewSchema,
);
const mutationSuccess = successSchema("TaskGraphMutationSuccess", graphMutationResultSchema);
const draftSuccess = successSchema("TaskGraphDraftSuccess", taskGraphDraftSchema);
const draftPreviewSuccess = successSchema(
  "TaskGraphDraftPreviewSuccess",
  taskGraphDraftPreviewSchema,
);
const draftDeleteSuccess = successSchema(
  "TaskGraphDraftDeleteSuccess",
  taskGraphDraftDeleteResultSchema,
);
const commonErrors = {
  400: jsonResponse("请求或任务图不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("资源不存在", errorResponseSchema),
  409: jsonResponse("资源、revision 或幂等键冲突", errorResponseSchema),
} as const;

export function createAdminTaskGraphRouter(service: GraphMutationService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw taskGraphErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/delivery-requests/{id}/task-graph/draft",
      summary: "读取任务图草稿",
      tags: ["后台任务图"],
      security: [{ BearerAuth: [] }],
      request: { params: graphPathSchema },
      responses: { 200: jsonResponse("任务图草稿", draftSuccess), ...commonErrors },
    }),
    async (c) => {
      const draft = await service.getDraft(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(draft), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/admin/delivery-requests/{id}/task-graph/draft",
      summary: "保存任务图草稿",
      tags: ["后台任务图"],
      security: [{ BearerAuth: [] }],
      request: {
        params: graphPathSchema,
        body: jsonBody(graphMutationRequestSchema, "草稿 Graph Mutation"),
      },
      responses: { 200: jsonResponse("任务图草稿已保存", draftSuccess), ...commonErrors },
    }),
    async (c) => {
      const draft = await service.saveDraft(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("json"),
      );
      return c.json(successBody(draft), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/delivery-requests/{id}/task-graph/draft/preview",
      summary: "预览任务图草稿",
      tags: ["后台任务图"],
      security: [{ BearerAuth: [] }],
      request: { params: graphPathSchema },
      responses: { 200: jsonResponse("草稿预览", draftPreviewSuccess), ...commonErrors },
    }),
    async (c) => {
      const preview = await service.previewDraft(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(preview), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/delivery-requests/{id}/task-graph/draft/apply",
      summary: "应用任务图草稿",
      tags: ["后台任务图"],
      security: [{ BearerAuth: [] }],
      request: { params: graphPathSchema },
      responses: { 201: jsonResponse("草稿已应用", mutationSuccess), ...commonErrors },
    }),
    async (c) => {
      const result = await service.applyDraft(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.get("requestId"),
      );
      return c.json(successBody(result), 201);
    },
  );

  router.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/admin/delivery-requests/{id}/task-graph/draft",
      summary: "删除任务图草稿",
      tags: ["后台任务图"],
      security: [{ BearerAuth: [] }],
      request: { params: graphPathSchema },
      responses: { 200: jsonResponse("任务图草稿已删除", draftDeleteSuccess), ...commonErrors },
    }),
    async (c) => {
      const result = await service.deleteDraft(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(result), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/delivery-requests/{id}/task-graph",
      summary: "后台读取任务图",
      tags: ["后台任务图"],
      security: [{ BearerAuth: [] }],
      request: { params: graphPathSchema },
      responses: { 200: jsonResponse("任务图", graphSuccess), ...commonErrors },
    }),
    async (c) => {
      const graph = await service.getGraph(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(graph), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/delivery-requests/{id}/task-graph/mutation-previews",
      summary: "预览任务图变更",
      tags: ["后台任务图"],
      security: [{ BearerAuth: [] }],
      request: {
        params: graphPathSchema,
        body: jsonBody(graphMutationRequestSchema, "Graph Mutation"),
      },
      responses: { 200: jsonResponse("校验和预览结果", mutationPreviewSuccess), ...commonErrors },
    }),
    async (c) => {
      const result = await service.previewMutation(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("json"),
      );
      return c.json(successBody(result), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/delivery-requests/{id}/task-graph/mutations",
      summary: "提交任务图变更",
      tags: ["后台任务图"],
      security: [{ BearerAuth: [] }],
      request: {
        params: graphPathSchema,
        body: jsonBody(graphMutationRequestSchema, "Graph Mutation"),
      },
      responses: { 201: jsonResponse("变更已提交", mutationSuccess), ...commonErrors },
    }),
    async (c) => {
      const result = await service.applyMutation(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(result), 201);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/delivery-requests/{id}/task-graph/mutations/{mutationId}",
      summary: "查询任务图变更结果",
      tags: ["后台任务图"],
      security: [{ BearerAuth: [] }],
      request: { params: graphMutationPathSchema },
      responses: { 200: jsonResponse("变更结果", mutationSuccess), ...commonErrors },
    }),
    async (c) => {
      const params = c.req.valid("param");
      const result = await service.getMutation(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        params.id,
        params.mutationId,
      );
      return c.json(successBody(result), 200);
    },
  );

  return router;
}
