import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { agentSaveVersionSchema, leaseTokenSchema } from "../app/workflow-dto";
import { deliveryRequestErrors as errors } from "../domain/error";
import type { WorkflowService } from "../service/workflow-service";
import { presentVersion, presentLease, versionSchema } from "./workflow-router";

// This identity belongs to the authenticated AI service, never to a user-supplied header.
const agent = { type: "agent" as const, id: "00000000-0000-4000-8000-000000000001" };
export function createAgentWorkflowRouter(service: WorkflowService, apiKey: string | undefined) {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw errors.invalidInput;
    },
  });
  router.use("/internal/v1/*", async (c, next) => {
    const supplied = c.req.header("X-Internal-API-Key");
    if (!apiKey || !supplied || !(await secureEqual(apiKey, supplied)))
      throw errors.authenticationRequired;
    await next();
  });
  const prefix = "/internal/v1/delivery-requests/{id}";
  const params = z.object({ id: z.uuid() });
  const common = { tags: ["Agent 内部工作流"], security: [{ InternalApiKey: [] }] };
  // Internal callers receive the same wire contract as human callers.
  const result = successSchema(
    "AgentLeaseResult",
    z.object({
      delivery_request_id: z.uuid(),
      editor_type: z.string(),
      editor_id: z.uuid(),
      lease_token: z.uuid(),
      acquired_at: z.string(),
      updated_at: z.string(),
      expires_at: z.string(),
    }),
  );
  router.openapi(
    createRoute({
      ...common,
      method: "get",
      path: prefix + "/workspace",
      summary: "Agent 获取交付版本工作区",
      request: { params },
      responses: {
        200: jsonResponse("当前工作区版本", successSchema("AgentWorkspace", versionSchema)),
      },
    }),
    async (c) =>
      c.json(
        successBody(
          presentVersion((await service.workspace(agent, c.req.valid("param").id)).current),
        ),
        200,
      ),
  );
  router.openapi(
    createRoute({
      ...common,
      method: "post",
      path: prefix + "/edit-lease",
      request: { params },
      responses: { 200: jsonResponse("租约", result) },
    }),
    async (c) =>
      c.json(
        successBody(presentLease(await service.acquireLease(agent, c.req.valid("param").id))),
        200,
      ),
  );
  router.openapi(
    createRoute({
      ...common,
      method: "put",
      path: prefix + "/edit-lease",
      request: { params, body: jsonBody(leaseTokenSchema, "续租") },
      responses: { 200: jsonResponse("租约", result) },
    }),
    async (c) =>
      c.json(
        successBody(
          presentLease(
            await service.renewLease(
              agent,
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
      request: { params, body: jsonBody(leaseTokenSchema, "释放") },
      responses: {
        200: jsonResponse(
          "已释放",
          successSchema("AgentLeaseReleased", z.object({ id: z.uuid() })),
        ),
      },
    }),
    async (c) =>
      c.json(
        successBody(
          await service.releaseLease(
            agent,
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
      summary: "Agent 保存交付候选版本",
      request: { params, body: jsonBody(agentSaveVersionSchema, "Agent 候选版本") },
      responses: {
        201: jsonResponse("不可变版本", successSchema("AgentVersionSaved", versionSchema)),
      },
    }),
    async (c) =>
      c.json(
        successBody(
          presentVersion(
            await service.save(
              agent,
              c.req.valid("param").id,
              c.req.valid("json"),
              c.get("requestId"),
            ),
          ),
        ),
        201,
      ),
  );
  return router;
}
async function secureEqual(a: string, b: string) {
  const digests = await Promise.all(
    [a, b].map((value) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
  );
  const left = new Uint8Array(digests[0]!),
    right = new Uint8Array(digests[1]!);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i]! ^ right[i]!;
  return difference === 0;
}
