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
  createTaskNodeCommentRequestSchema,
  listCommentsQuerySchema,
  taskNodeCommentPathSchema,
  taskNodeCommentSchema,
} from "../app/dto";
import { taskDiscussionErrors } from "../domain/error";
import type { TaskDiscussionService } from "../service/task-discussion-service";
import { presentComment } from "./task-discussion-http";

const commentSuccess = successSchema("TaskNodeCommentSuccess", taskNodeCommentSchema);
const commentPageSuccess = pageSchema("TaskNodeCommentPageSuccess", taskNodeCommentSchema);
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
      method: "post",
      path: "/api/v1/delivery-requests/{id}/task-graph/nodes/{nodeRef}/comments",
      summary: "创建任务节点评论",
      tags: ["任务评论"],
      security: [{ BearerAuth: [] }],
      request: {
        params: taskNodeCommentPathSchema,
        body: jsonBody(createTaskNodeCommentRequestSchema, "评论"),
      },
      responses: { 201: jsonResponse("评论创建成功", commentSuccess), ...commonErrors },
    }),
    async (c) => {
      const params = c.req.valid("param");
      const result = await service.createComment(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        params.id,
        params.nodeRef,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentComment(result.comment, result.nodeRef)), 201);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/delivery-requests/{id}/task-graph/nodes/{nodeRef}/comments",
      summary: "列出任务节点评论",
      tags: ["任务评论"],
      security: [{ BearerAuth: [] }],
      request: { params: taskNodeCommentPathSchema, query: listCommentsQuerySchema },
      responses: { 200: jsonResponse("评论列表", commentPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const params = c.req.valid("param");
      const page = await service.listComments(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        params.id,
        params.nodeRef,
        c.req.valid("query"),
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

  return router;
}
