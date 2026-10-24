import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActorType } from "@wayline/common/identity";
import {
  jsonBody,
  jsonResponse,
  successBody,
  successSchema,
} from "@wayline/platform/http/contract";
import {
  acceptInvitationRequestSchema,
  acceptedInvitationSchema,
  invitationPreviewSchema,
  previewInvitationQuerySchema,
} from "../app/invitation-dto";
import { organizationErrors } from "../domain/error";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import type { InvitationService } from "../service/invitation-service";
import { presentAcceptance, presentInvitationPreview } from "./invitation-http";

const previewSuccessSchema = successSchema("InvitationPreviewSuccess", invitationPreviewSchema);
const acceptSuccessSchema = successSchema("AcceptedInvitationSuccess", acceptedInvitationSchema);

export function createInvitationRouter(service: InvitationService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw organizationErrors.invalidInput;
    },
  });

  // 预览不消费邀请，且不声明 BearerAuth：邮件安全网关会预取链接，未注册访客也需要能看到组织名。
  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/invitations",
      summary: "预览邀请",
      tags: ["组织邀请"],
      request: { query: previewInvitationQuerySchema },
      responses: {
        200: jsonResponse("邀请预览", previewSuccessSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        404: jsonResponse("邀请不存在", errorResponseSchema),
      },
    }),
    async (c) => {
      const preview = await service.preview(c.req.valid("query").token);
      return c.json(successBody(presentInvitationPreview(preview)), 200);
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/invitations/accept",
      summary: "接受邀请加入组织",
      tags: ["组织邀请"],
      security: [{ BearerAuth: [] }],
      request: { body: jsonBody(acceptInvitationRequestSchema, "邀请令牌") },
      responses: {
        200: jsonResponse("已加入组织", acceptSuccessSchema),
        400: jsonResponse("请求不合法", errorResponseSchema),
        401: jsonResponse("未认证", errorResponseSchema),
        403: jsonResponse("身份类型无权访问", errorResponseSchema),
        404: jsonResponse("邀请不存在", errorResponseSchema),
        409: jsonResponse("状态冲突", errorResponseSchema),
      },
    }),
    async (c) => {
      const result = await service.accept(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("json").token,
        c.get("requestId"),
      );
      return c.json(successBody(presentAcceptance(result)), 200);
    },
  );

  return router;
}
