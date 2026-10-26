import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import { errorResponseSchema } from "../../shared/controller/http";
import { agentSaveVersionSchema } from "../app/workflow-dto";
import { deliveryRequestErrors as errors } from "../domain/error";
import type { WorkflowService } from "../service/workflow-service";
import { presentVersion, versionSchema } from "../app/workflow-presentation";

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
  const errorResponses = {
    400: jsonResponse("请求不合法", errorResponseSchema),
    401: jsonResponse("内部 API 密钥无效", errorResponseSchema),
    404: jsonResponse("交付需求不存在", errorResponseSchema),
    409: jsonResponse("Current Version 已变化或 Analysis 重复提交不同内容", errorResponseSchema),
  } as const;
  router.openapi(
    createRoute({
      ...common,
      method: "get",
      path: prefix + "/workspace",
      summary: "Agent 获取交付版本工作区",
      request: { params },
      responses: {
        200: jsonResponse("当前工作区版本", successSchema("AgentWorkspace", versionSchema)),
        ...errorResponses,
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
      path: prefix + "/versions",
      summary: "Agent 保存交付候选版本",
      request: { params, body: jsonBody(agentSaveVersionSchema, "Agent 候选版本") },
      responses: {
        201: jsonResponse("不可变版本", successSchema("AgentVersionSaved", versionSchema)),
        ...errorResponses,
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
