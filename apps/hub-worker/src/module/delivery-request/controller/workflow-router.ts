import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import { pageQuerySchema } from "@wayline/common/pagination";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
  pageBody,
  pageSchema,
} from "@wayline/platform/http/contract";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import {
  changeCommandSchema,
  userChangeCommandSchema,
  createChangeSchema,
  leaseTokenSchema,
  restoreVersionSchema,
  saveVersionSchema,
} from "../app/workflow-dto";
import { deliveryRequestErrors } from "../domain/error";
import { versionPayloadSchema } from "../domain/version-payload";
import type {
  DeliveryRequestVersion,
  DeliveryRequestVersionSummary,
  DeliveryRequestChange,
  EditLease,
} from "../domain/workflow";
import type { WorkflowService } from "../service/workflow-service";

const timestamp = z.iso.datetime({ offset: true });
export const versionSchema = z
  .object({
    id: z.uuid(),
    delivery_request_id: z.uuid(),
    version_payload: versionPayloadSchema,
    content_hash: z.string(),
    name: z.string().nullable(),
    description: z.string().nullable(),
    is_autosaved: z.boolean(),
    source_agent_analysis_id: z.uuid().nullable(),
    created_by_type: z.enum(["user", "admin", "agent", "system"]),
    created_by_id: z.uuid().nullable(),
    created_at: timestamp,
  })
  .meta({ id: "DeliveryRequestVersion" });
export const versionSummarySchema = versionSchema
  .omit({ version_payload: true })
  .meta({ id: "DeliveryRequestVersionSummary" });
export const changeSchema = z
  .object({
    id: z.uuid(),
    delivery_request_id: z.uuid(),
    baseline_version_id: z.uuid(),
    candidate_version_id: z.uuid(),
    status: z.enum(["waiting_review", "changes_requested", "applied", "withdrawn"]),
    user_confirmed_version_id: z.uuid().nullable(),
    user_confirmed_at: timestamp.nullable(),
    admin_confirmed_version_id: z.uuid().nullable(),
    admin_confirmed_by: z.uuid().nullable(),
    admin_confirmed_at: timestamp.nullable(),
    feedback: z.string().nullable(),
    lock_version: z.number().int(),
    created_by_type: z.string(),
    created_by_id: z.uuid(),
    updated_by_type: z.string(),
    updated_by_id: z.uuid(),
    applied_at: timestamp.nullable(),
    withdrawn_at: timestamp.nullable(),
    created_at: timestamp,
    updated_at: timestamp,
  })
  .meta({ id: "DeliveryRequestChange" });
const leaseSchema = z
  .object({
    delivery_request_id: z.uuid(),
    editor_type: z.enum(["user", "admin"]),
    editor_id: z.uuid(),
    lease_token: z.uuid(),
    expires_at: timestamp,
    acquired_at: timestamp,
    updated_at: timestamp,
  })
  .meta({ id: "DeliveryRequestEditLease" });
const node = versionPayloadSchema.shape.graph.shape.nodes.element;
const edge = versionPayloadSchema.shape.graph.shape.edges.element;
const diffSchema = z
  .object({
    nodes: z.object({
      added: z.array(node),
      removed: z.array(node),
      updated: z.array(z.object({ before: node, after: node })),
    }),
    edges: z.object({
      added: z.array(edge),
      removed: z.array(edge),
      updated: z.array(z.object({ before: edge, after: edge })),
    }),
  })
  .meta({ id: "DeliveryRequestVersionDiff" });
const path = z.object({ id: z.uuid() });
const versionPath = path.extend({ versionId: z.uuid() });
const changePath = path.extend({ changeId: z.uuid() });
const organizationQuery = z.object({ organization_id: z.uuid().optional() });
const pageQuery = pageQuerySchema.extend(organizationQuery.shape);
const diffQuery = z.object({ before: z.uuid(), after: z.uuid() }).extend(organizationQuery.shape);
const errors = {
  400: jsonResponse("Invalid input", errorResponseSchema),
  401: jsonResponse("Unauthenticated", errorResponseSchema),
  403: jsonResponse("Forbidden", errorResponseSchema),
  404: jsonResponse("Not found", errorResponseSchema),
  409: jsonResponse("Stale version, lease or review", errorResponseSchema),
};

export function createWorkflowRouter(service: WorkflowService, type: ActorType) {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw deliveryRequestErrors.invalidInput;
    },
  });
  const prefix =
    type === ActorType.AdminUser
      ? "/api/v1/admin/delivery-requests/{id}"
      : "/api/v1/delivery-requests/{id}";
  const summaryPrefix = type === ActorType.AdminUser ? "后台" : "";
  const label = type === ActorType.AdminUser ? "AdminWorkflow" : "UserWorkflow";
  const common = { tags: ["交付版本工作流"], security: [{ BearerAuth: [] }] };
  router.openapi(
    createRoute({
      ...common,
      method: "get",
      path: prefix + "/workspace",
      summary: summaryPrefix + "获取交付版本工作区",
      request: { params: path },
      responses: {
        200: jsonResponse(
          "工作区",
          successSchema(
            label + "Workspace",
            z.object({
              current: versionSchema,
              published: versionSchema,
              change: changeSchema.nullable(),
              lease: leaseSchema
                .pick({ editor_type: true, editor_id: true, expires_at: true })
                .nullable(),
            }),
          ),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const result = await service.workspace(
        actorFromRequest(c.req.raw, type),
        c.req.valid("param").id,
      );
      return c.json(
        successBody({
          current: presentVersion(result.current),
          published: presentVersion(result.published),
          change: result.change ? presentChange(result.change) : null,
          lease: result.lease
            ? {
                editor_type: result.lease.editorType,
                editor_id: result.lease.editorId,
                expires_at: result.lease.expiresAt.toISOString(),
              }
            : null,
        }),
        200,
      );
    },
  );
  router.openapi(
    createRoute({
      ...common,
      method: "post",
      path: prefix + "/edit-lease",
      summary: summaryPrefix + "获取工作区编辑租约",
      request: { params: path },
      responses: {
        200: jsonResponse("编辑租约", successSchema(label + "Lease", leaseSchema)),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        successBody(
          presentLease(
            await service.acquireLease(actorFromRequest(c.req.raw, type), c.req.valid("param").id),
          ),
        ),
        200,
      ),
  );
  router.openapi(
    createRoute({
      ...common,
      method: "put",
      path: prefix + "/edit-lease",
      summary: summaryPrefix + "续期工作区编辑租约",
      request: { params: path, body: jsonBody(leaseTokenSchema, "续租令牌") },
      responses: {
        200: jsonResponse("续租", successSchema(label + "RenewLease", leaseSchema)),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        successBody(
          presentLease(
            await service.renewLease(
              actorFromRequest(c.req.raw, type),
              c.req.valid("param").id,
              c.req.valid("json").lease_token,
            ),
          ),
        ),
        200,
      ),
  );
  router.openapi(
    createRoute({
      ...common,
      method: "delete",
      path: prefix + "/edit-lease",
      summary: summaryPrefix + "释放工作区编辑租约",
      request: { params: path, body: jsonBody(leaseTokenSchema, "释放租约") },
      responses: {
        200: jsonResponse(
          "已释放",
          successSchema(label + "ReleaseLease", z.object({ id: z.uuid() })),
        ),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        successBody(
          await service.releaseLease(
            actorFromRequest(c.req.raw, type),
            c.req.valid("param").id,
            c.req.valid("json").lease_token,
          ),
        ),
        200,
      ),
  );
  router.openapi(
    createRoute({
      ...common,
      method: "post",
      path: prefix + "/versions",
      summary: summaryPrefix + "保存交付版本",
      request: { params: path, body: jsonBody(saveVersionSchema, "工作区完整快照") },
      responses: {
        201: jsonResponse("保存版本", successSchema(label + "SaveVersion", versionSchema)),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        successBody(
          presentVersion(
            await service.save(
              actorFromRequest(c.req.raw, type),
              c.req.valid("param").id,
              c.req.valid("json"),
              c.get("requestId"),
            ),
          ),
        ),
        201,
      ),
  );
  router.openapi(
    createRoute({
      ...common,
      method: "get",
      path: prefix + "/versions",
      summary: summaryPrefix + "列出交付版本",
      request: { params: path, query: pageQuery },
      responses: {
        200: jsonResponse("版本历史", pageSchema(label + "Versions", versionSummarySchema)),
        ...errors,
      },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const page = await service.listVersions(
        actorFromRequest(c.req.raw, type),
        c.req.valid("param").id,
        { limit: query.limit, ...(query.cursor ? { cursor: query.cursor } : {}) },
        boundary(query.organization_id),
      );
      return c.json(pageBody(page.items.map(presentVersionSummary), page.nextCursor), 200);
    },
  );
  router.openapi(
    createRoute({
      ...common,
      method: "get",
      path: prefix + "/versions/{versionId}",
      summary: summaryPrefix + "获取交付版本详情",
      request: { params: versionPath, query: organizationQuery },
      responses: {
        200: jsonResponse("版本详情", successSchema(label + "Version", versionSchema)),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        successBody(
          presentVersion(
            await service.getVersion(
              actorFromRequest(c.req.raw, type),
              c.req.valid("param").id,
              c.req.valid("param").versionId,
              boundary(c.req.valid("query").organization_id),
            ),
          ),
        ),
        200,
      ),
  );
  router.openapi(
    createRoute({
      ...common,
      method: "post",
      path: prefix + "/versions/{versionId}/restore",
      summary: summaryPrefix + "恢复交付历史版本",
      request: { params: versionPath, body: jsonBody(restoreVersionSchema, "恢复历史版本") },
      responses: {
        201: jsonResponse("新恢复版本", successSchema(label + "Restore", versionSchema)),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        successBody(
          presentVersion(
            await service.restore(
              actorFromRequest(c.req.raw, type),
              c.req.valid("param").id,
              c.req.valid("param").versionId,
              c.req.valid("json"),
              c.get("requestId"),
            ),
          ),
        ),
        201,
      ),
  );
  router.openapi(
    createRoute({
      ...common,
      method: "get",
      path: prefix + "/version-diff",
      summary: summaryPrefix + "比较交付版本差异",
      request: { params: path, query: diffQuery },
      responses: {
        200: jsonResponse("版本差异", successSchema(label + "Diff", diffSchema)),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        successBody(
          await service.diff(
            actorFromRequest(c.req.raw, type),
            c.req.valid("param").id,
            c.req.valid("query").before,
            c.req.valid("query").after,
            boundary(c.req.valid("query").organization_id),
          ),
        ),
        200,
      ),
  );
  router.openapi(
    createRoute({
      ...common,
      method: "post",
      path: prefix + "/changes",
      summary: summaryPrefix + "发起交付版本审批",
      request: {
        params: path,
        query: organizationQuery,
        body: jsonBody(createChangeSchema, "发起审批"),
      },
      responses: {
        201: jsonResponse("审批请求", successSchema(label + "CreateChange", changeSchema)),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        successBody(
          presentChange(
            await service.createChange(
              actorFromRequest(c.req.raw, type),
              c.req.valid("param").id,
              c.req.valid("json"),
              c.get("requestId"),
              boundary(c.req.valid("query").organization_id),
            ),
          ),
        ),
        201,
      ),
  );
  router.openapi(
    createRoute({
      ...common,
      method: "get",
      path: prefix + "/changes",
      summary: summaryPrefix + "列出交付版本审批",
      request: { params: path, query: pageQuery },
      responses: {
        200: jsonResponse("审批历史", pageSchema(label + "Changes", changeSchema)),
        ...errors,
      },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const page = await service.listChanges(
        actorFromRequest(c.req.raw, type),
        c.req.valid("param").id,
        { limit: query.limit, ...(query.cursor ? { cursor: query.cursor } : {}) },
        boundary(query.organization_id),
      );
      return c.json(pageBody(page.items.map(presentChange), page.nextCursor), 200);
    },
  );
  router.openapi(
    createRoute({
      ...common,
      method: "get",
      path: prefix + "/changes/{changeId}",
      summary: summaryPrefix + "获取交付版本审批详情",
      request: { params: changePath, query: organizationQuery },
      responses: {
        200: jsonResponse(
          "审批详情",
          successSchema(
            label + "ChangeDetail",
            z.object({ change: changeSchema, diff: diffSchema }),
          ),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const result = await service.getChange(
        actorFromRequest(c.req.raw, type),
        c.req.valid("param").id,
        c.req.valid("param").changeId,
        boundary(c.req.valid("query").organization_id),
      );
      return c.json(successBody({ change: presentChange(result.change), diff: result.diff }), 200);
    },
  );
  router.openapi(
    createRoute({
      ...common,
      method: "post",
      path: prefix + "/changes/{changeId}/commands",
      summary: summaryPrefix + "执行交付版本审批命令",
      request: {
        params: changePath,
        query: organizationQuery,
        body: jsonBody(
          type === ActorType.AdminUser ? changeCommandSchema : userChangeCommandSchema,
          "审批命令（仅管理员可更换候选）",
        ),
      },
      responses: {
        200: jsonResponse("审批结果", successSchema(label + "Command", changeSchema)),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        successBody(
          presentChange(
            await service.command(
              actorFromRequest(c.req.raw, type),
              c.req.valid("param").id,
              c.req.valid("param").changeId,
              c.req.valid("json"),
              c.get("requestId"),
              boundary(c.req.valid("query").organization_id),
            ),
          ),
        ),
        200,
      ),
  );
  return router;
}

function boundary(organizationId: string | undefined) {
  return organizationId ? { expectedOrganizationId: organizationId } : {};
}
export function presentVersion(v: DeliveryRequestVersion) {
  return {
    id: v.id,
    delivery_request_id: v.deliveryRequestId,
    version_payload: v.versionPayload,
    content_hash: v.contentHash,
    name: v.name,
    description: v.description,
    is_autosaved: v.isAutosaved,
    source_agent_analysis_id: v.sourceAgentAnalysisId,
    created_by_type: v.createdByType,
    created_by_id: v.createdById,
    created_at: v.createdAt.toISOString(),
  };
}
export function presentVersionSummary(v: DeliveryRequestVersionSummary) {
  return {
    id: v.id,
    delivery_request_id: v.deliveryRequestId,
    content_hash: v.contentHash,
    name: v.name,
    description: v.description,
    is_autosaved: v.isAutosaved,
    source_agent_analysis_id: v.sourceAgentAnalysisId,
    created_by_type: v.createdByType,
    created_by_id: v.createdById,
    created_at: v.createdAt.toISOString(),
  };
}
export function presentLease(v: EditLease) {
  return {
    delivery_request_id: v.deliveryRequestId,
    editor_type: v.editorType,
    editor_id: v.editorId,
    lease_token: v.leaseToken,
    expires_at: v.expiresAt.toISOString(),
    acquired_at: v.acquiredAt.toISOString(),
    updated_at: v.updatedAt.toISOString(),
  };
}
export function presentChange(v: DeliveryRequestChange) {
  return {
    id: v.id,
    delivery_request_id: v.deliveryRequestId,
    baseline_version_id: v.baselineVersionId,
    candidate_version_id: v.candidateVersionId,
    status: v.status,
    user_confirmed_version_id: v.userConfirmedVersionId,
    user_confirmed_at: v.userConfirmedAt?.toISOString() ?? null,
    admin_confirmed_version_id: v.adminConfirmedVersionId,
    admin_confirmed_by: v.adminConfirmedBy,
    admin_confirmed_at: v.adminConfirmedAt?.toISOString() ?? null,
    feedback: v.feedback,
    lock_version: v.lockVersion,
    created_by_type: v.createdByType,
    created_by_id: v.createdById,
    updated_by_type: v.updatedByType,
    updated_by_id: v.updatedById,
    applied_at: v.appliedAt?.toISOString() ?? null,
    withdrawn_at: v.withdrawnAt?.toISOString() ?? null,
    created_at: v.createdAt.toISOString(),
    updated_at: v.updatedAt.toISOString(),
  };
}
