import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { organizationUserSchema } from "../../organization/app/dto";
import { presentUserOrganization } from "../../organization/controller/organization-http";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import { deliveryRequestPathSchema, deliveryRequestSchema } from "../app/dto";
import { offlineVersionSubmissionSchema } from "../app/workflow-dto";
import { deliveryRequestErrors as errors } from "../domain/error";
import type { DeliveryRequestContextQuery } from "../service/delivery-request-context-query";
import type { WorkflowService } from "../service/workflow-service";
import { presentDeliveryRequest } from "./delivery-request-http";
import {
  changeSchema,
  presentChange,
  presentVersion,
  versionSchema,
} from "../app/workflow-presentation";

const organizationQuerySchema = z.object({ organization_id: z.uuid() });
const contextSchema = z
  .object({
    organization: organizationUserSchema,
    delivery_request: deliveryRequestSchema,
    current_version: versionSchema,
    published_version: versionSchema.nullable(),
    open_change: changeSchema.nullable(),
    supported_schemas: z.object({
      task_graph_version: z.literal("task-graph-version/v1"),
      graph_document: z.literal("graph-document/v3"),
    }),
  })
  .meta({ id: "DeliveryRequestContextView" });
const common = { tags: ["交付版本工作流"], security: [{ BearerAuth: [] }] };
const errorResponses = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("组织、成员关系或交付需求不存在", errorResponseSchema),
  409: jsonResponse("Current Version 已变化", errorResponseSchema),
} as const;

export function createOfflineWorkflowRouter(
  contextQuery: DeliveryRequestContextQuery,
  workflow: WorkflowService,
): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw errors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      ...common,
      method: "get",
      path: "/api/v1/delivery-requests/{id}/context",
      operationId: "getDeliveryRequestContext",
      summary: "获取一致的交付需求分析上下文",
      request: { params: deliveryRequestPathSchema, query: organizationQuerySchema },
      responses: {
        200: jsonResponse(
          "分析上下文",
          successSchema("DeliveryRequestContextSuccess", contextSchema),
        ),
        ...errorResponses,
      },
    }),
    async (c) => {
      const result = await contextQuery.get(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        c.req.valid("query").organization_id,
        c.req.valid("param").id,
      );
      return c.json(
        successBody({
          organization: presentUserOrganization({
            organization: result.organization,
            currentUserRole: result.currentUserRole,
          }),
          delivery_request: presentDeliveryRequest(result.request),
          current_version: presentVersion(result.current),
          published_version: result.published ? presentVersion(result.published) : null,
          open_change: result.openChange ? presentChange(result.openChange) : null,
          supported_schemas: {
            task_graph_version: "task-graph-version/v1" as const,
            graph_document: "graph-document/v3" as const,
          },
        }),
        200,
      );
    },
  );

  router.openapi(
    createRoute({
      ...common,
      method: "post",
      path: "/api/v1/delivery-requests/{id}/version-submissions",
      operationId: "submitOfflineDeliveryRequestVersion",
      summary: "无编辑租约提交离线生成的交付版本",
      request: {
        params: deliveryRequestPathSchema,
        query: organizationQuerySchema,
        body: jsonBody(offlineVersionSubmissionSchema, "完整任务图版本"),
      },
      responses: {
        201: jsonResponse(
          "提交版本",
          successSchema("OfflineDeliveryRequestVersionSuccess", versionSchema),
        ),
        ...errorResponses,
      },
    }),
    async (c) => {
      const version = await workflow.submitVersion(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
        { expectedOrganizationId: c.req.valid("query").organization_id },
      );
      return c.json(successBody(presentVersion(version)), 201);
    },
  );

  return router;
}
