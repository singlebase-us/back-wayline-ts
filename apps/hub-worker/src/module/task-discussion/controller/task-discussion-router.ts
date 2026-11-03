import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonResponse,
  pageBody,
  pageSchema,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import {
  organizationBoundaryQuerySchema,
  deliveryRequestPathSchema,
} from "../../delivery-request/app/dto";
import {
  listCommentsByNodesQuerySchema,
  listCommentsQuerySchema,
  nodeCommentsBatchSchema,
  parseNodeRefs,
  taskNodeCommentPathSchema,
  taskNodeCommentSchema,
} from "../app/dto";
import { taskDiscussionErrors } from "../domain/error";
import type { TaskDiscussionService } from "../service/task-discussion-service";
import { presentComment, presentCommentBatch } from "./task-discussion-http";

const commentPageSuccess = pageSchema("TaskNodeCommentPageSuccess", taskNodeCommentSchema);
const commentsBatchSuccess = successSchema("TaskNodeCommentsBatchSuccess", nodeCommentsBatchSchema);
const commonErrors = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("资源不存在", errorResponseSchema),
  409: jsonResponse("资源冲突", errorResponseSchema),
} as const;

export function createTaskDiscussionRouter(service: TaskDiscussionService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw taskDiscussionErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/delivery-requests/{id}/task-graph/nodes/{nodeRef}/comments",
      summary: "列出任务节点评论",
      tags: ["任务评论"],
      security: [{ BearerAuth: [] }],
      request: {
        params: taskNodeCommentPathSchema,
        query: listCommentsQuerySchema.extend(organizationBoundaryQuerySchema.shape),
      },
      responses: { 200: jsonResponse("评论列表", commentPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const params = c.req.valid("param");
      const page = await service.listComments(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        params.id,
        params.nodeRef,
        c.req.valid("query"),
        boundary(c.req.valid("query").organization_id),
      );
      return c.json(
        pageBody(
          page.items.map((comment) => presentComment(comment, page.nodeRef)),
          page.nextCursor,
        ),
        200,
      );
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/delivery-requests/{id}/task-graph/comments",
      summary: "按节点批量列出任务评论",
      tags: ["任务评论"],
      security: [{ BearerAuth: [] }],
      request: {
        params: deliveryRequestPathSchema,
        query: listCommentsByNodesQuerySchema,
      },
      responses: { 200: jsonResponse("评论批量列表", commentsBatchSuccess), ...commonErrors },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const batch = await service.listCommentsByNodes(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
        parseNodeRefs(query.node_refs),
        boundary(query.organization_id),
      );
      return c.json(successBody(presentCommentBatch(batch)), 200);
    },
  );

  return router;
}

function boundary(organizationId: string | undefined) {
  return organizationId ? { expectedOrganizationId: organizationId } : {};
}
