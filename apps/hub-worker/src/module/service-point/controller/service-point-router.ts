import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonResponse,
  pageBody,
  pageSchema,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { organizationBoundaryQuerySchema } from "../../delivery-request/app/dto";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import {
  deductionSchema,
  ledgerEntrySchema,
  listDeductionsQuerySchema,
  listLedgerEntriesQuerySchema,
  resourcePathSchema,
  servicePointAccountSchema,
  taskNodeServicePointPathSchema,
  usageSchema,
} from "../app/dto";
import { servicePointErrors } from "../domain/error";
import type { ServicePointService } from "../service/service-point-service";
import {
  presentAccount,
  presentDeduction,
  presentLedgerEntry,
  presentUsage,
} from "./service-point-http";

const accountSuccess = successSchema("ServicePointAccountSuccess", servicePointAccountSchema);
const entryPageSuccess = pageSchema("ServicePointLedgerEntryPageSuccess", ledgerEntrySchema);
const deductionPageSuccess = pageSchema("ServicePointDeductionPageSuccess", deductionSchema);
const usageSuccess = successSchema("ServicePointUsageSuccess", usageSchema);
const commonErrors = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("资源不存在或无组织访问权", errorResponseSchema),
} as const;
const tags = ["服务点数"];

export function createServicePointRouter(service: ServicePointService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw servicePointErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/organizations/{id}/service-point-account",
      summary: "读取组织服务点数账户",
      tags,
      security: [{ BearerAuth: [] }],
      request: { params: resourcePathSchema },
      responses: { 200: jsonResponse("账户", accountSuccess), ...commonErrors },
    }),
    async (c) => {
      const account = await service.getAccount(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        c.req.valid("param").id,
      );
      return c.json(successBody(presentAccount(account)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/organizations/{id}/service-point-entries",
      summary: "列出组织服务点数流水",
      tags,
      security: [{ BearerAuth: [] }],
      request: { params: resourcePathSchema, query: listLedgerEntriesQuerySchema },
      responses: { 200: jsonResponse("流水列表", entryPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const page = await service.listEntries(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        c.req.valid("param").id,
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentLedgerEntry), page.nextCursor), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/delivery-requests/{id}/deductions",
      summary: "列出交付需求扣费记录",
      tags,
      security: [{ BearerAuth: [] }],
      request: { params: resourcePathSchema, query: listDeductionsQuerySchema },
      responses: { 200: jsonResponse("扣费记录列表", deductionPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const page = await service.listDeductions(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        c.req.valid("param").id,
        undefined,
        query,
        boundary(query.organization_id),
      );
      return c.json(pageBody(page.items.map(presentDeduction), page.nextCursor), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/delivery-requests/{id}/task-graph/nodes/{nodeRef}/deductions",
      summary: "列出任务节点扣费记录",
      tags,
      security: [{ BearerAuth: [] }],
      request: { params: taskNodeServicePointPathSchema, query: listDeductionsQuerySchema },
      responses: { 200: jsonResponse("扣费记录列表", deductionPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const params = c.req.valid("param");
      const query = c.req.valid("query");
      const page = await service.listDeductions(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        params.id,
        params.nodeRef,
        query,
        boundary(query.organization_id),
      );
      return c.json(pageBody(page.items.map(presentDeduction), page.nextCursor), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/delivery-requests/{id}/service-point-usage",
      summary: "读取交付需求的工时额度使用情况",
      tags,
      security: [{ BearerAuth: [] }],
      request: { params: resourcePathSchema, query: organizationBoundaryQuerySchema },
      responses: { 200: jsonResponse("额度使用情况", usageSuccess), ...commonErrors },
    }),
    async (c) => {
      const usage = await service.getUsage(
        actorFromRequest(c.req.raw, ActorType.HubUser, { cli: true }),
        c.req.valid("param").id,
        boundary(c.req.valid("query").organization_id),
      );
      return c.json(successBody(presentUsage(usage)), 200);
    },
  );

  return router;
}

function boundary(organizationId: string | undefined) {
  return organizationId ? { expectedOrganizationId: organizationId } : {};
}
