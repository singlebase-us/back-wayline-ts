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
  adminDeductionSchema,
  adminLedgerEntrySchema,
  adminListDeductionsQuerySchema,
  createDeductionRequestSchema,
  createLedgerEntryRequestSchema,
  deductionResultSchema,
  ledgerEntryResultSchema,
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
  presentAdminDeduction,
  presentAdminLedgerEntry,
  presentNodeQuota,
  presentUsage,
} from "./service-point-http";

const accountSuccess = successSchema("AdminServicePointAccountSuccess", servicePointAccountSchema);
const entryPageSuccess = pageSchema(
  "AdminServicePointLedgerEntryPageSuccess",
  adminLedgerEntrySchema,
);
const deductionPageSuccess = pageSchema(
  "AdminServicePointDeductionPageSuccess",
  adminDeductionSchema,
);
const usageSuccess = successSchema("AdminServicePointUsageSuccess", usageSchema);
const entryResultSuccess = successSchema(
  "AdminServicePointLedgerEntryResultSuccess",
  ledgerEntryResultSchema,
);
const deductionResultSuccess = successSchema(
  "AdminServicePointDeductionResultSuccess",
  deductionResultSchema,
);
const commonErrors = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("资源不存在", errorResponseSchema),
} as const;
const writeErrors = {
  ...commonErrors,
  409: jsonResponse("账户版本冲突、余额不足、超出任务额度或节点不可扣除", errorResponseSchema),
} as const;
const tags = ["后台服务点数"];
const deductionsPath = "/api/v1/admin/delivery-requests/{id}/task-graph/nodes/{nodeRef}/deductions";

export function createAdminServicePointRouter(service: ServicePointService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw servicePointErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/organizations/{id}/service-point-account",
      summary: "后台读取组织服务点数账户",
      tags,
      security: [{ BearerAuth: [] }],
      request: { params: resourcePathSchema },
      responses: { 200: jsonResponse("账户", accountSuccess), ...commonErrors },
    }),
    async (c) => {
      const account = await service.getAccount(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(presentAccount(account)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/organizations/{id}/service-point-entries",
      summary: "后台列出组织服务点数流水",
      tags,
      security: [{ BearerAuth: [] }],
      request: { params: resourcePathSchema, query: listLedgerEntriesQuerySchema },
      responses: { 200: jsonResponse("流水列表", entryPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const page = await service.listEntries(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentAdminLedgerEntry), page.nextCursor), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/organizations/{id}/service-point-entries",
      summary: "后台充值或调整组织服务点数",
      tags,
      security: [{ BearerAuth: [] }],
      request: {
        params: resourcePathSchema,
        body: jsonBody(createLedgerEntryRequestSchema, "充值或调整"),
      },
      responses: { 201: jsonResponse("流水已写入", entryResultSuccess), ...writeErrors },
    }),
    async (c) => {
      const result = await service.createEntry(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(
        successBody({
          account: presentAccount(result.account),
          entry: presentAdminLedgerEntry(result.entry),
        }),
        201,
      );
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: deductionsPath,
      summary: "后台按任务节点扣除服务工时",
      tags,
      security: [{ BearerAuth: [] }],
      request: {
        params: taskNodeServicePointPathSchema,
        body: jsonBody(createDeductionRequestSchema, "扣除"),
      },
      responses: { 201: jsonResponse("扣除成功", deductionResultSuccess), ...writeErrors },
    }),
    async (c) => {
      const params = c.req.valid("param");
      const result = await service.deduct(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        params.id,
        params.nodeRef,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(
        successBody({
          account: presentAccount(result.account),
          deduction: presentAdminDeduction(result.deduction),
          node: presentNodeQuota(result.node),
        }),
        201,
      );
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: deductionsPath,
      summary: "后台列出任务节点扣费记录",
      tags,
      security: [{ BearerAuth: [] }],
      request: { params: taskNodeServicePointPathSchema, query: adminListDeductionsQuerySchema },
      responses: { 200: jsonResponse("扣费记录列表", deductionPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const params = c.req.valid("param");
      const page = await service.listDeductions(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        params.id,
        params.nodeRef,
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentAdminDeduction), page.nextCursor), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/delivery-requests/{id}/deductions",
      summary: "后台列出交付需求扣费记录",
      tags,
      security: [{ BearerAuth: [] }],
      request: { params: resourcePathSchema, query: adminListDeductionsQuerySchema },
      responses: { 200: jsonResponse("扣费记录列表", deductionPageSuccess), ...commonErrors },
    }),
    async (c) => {
      const page = await service.listDeductions(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
        undefined,
        c.req.valid("query"),
      );
      return c.json(pageBody(page.items.map(presentAdminDeduction), page.nextCursor), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/delivery-requests/{id}/service-point-usage",
      summary: "后台读取交付需求的工时额度使用情况",
      tags,
      security: [{ BearerAuth: [] }],
      request: { params: resourcePathSchema },
      responses: { 200: jsonResponse("额度使用情况", usageSuccess), ...commonErrors },
    }),
    async (c) => {
      const usage = await service.getUsage(
        actorFromRequest(c.req.raw, ActorType.AdminUser),
        c.req.valid("param").id,
      );
      return c.json(successBody(presentUsage(usage)), 200);
    },
  );

  return router;
}
