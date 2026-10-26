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
import {
  createOrganizationInvitationRequestSchema,
  createdOrganizationInvitationSchema,
  invitationPathSchema,
  listOrganizationInvitationsQuerySchema,
  organizationInvitationSchema,
  revokedInvitationSchema,
} from "../app/invitation-dto";
import { organizationPathSchema } from "../app/dto";
import { organizationErrors } from "../domain/error";
import { actorFromRequest, errorResponseSchema } from "../../shared/controller/http";
import type { InvitationService } from "../service/invitation-service";
import { presentCreatedInvitation, presentInvitation } from "./invitation-http";

const createdInvitationSuccessSchema = successSchema(
  "CreatedOrganizationInvitationSuccess",
  createdOrganizationInvitationSchema,
);
const invitationPageSchema = pageSchema(
  "OrganizationInvitationPageSuccess",
  organizationInvitationSchema,
);
const revokedSuccessSchema = successSchema("RevokedInvitationSuccess", revokedInvitationSchema);

const commonErrors = {
  400: jsonResponse("请求不合法", errorResponseSchema),
  401: jsonResponse("未认证", errorResponseSchema),
  403: jsonResponse("身份类型无权访问", errorResponseSchema),
  404: jsonResponse("组织或邀请不存在", errorResponseSchema),
  409: jsonResponse("状态冲突", errorResponseSchema),
} as const;

export function createOrganizationInvitationRouter(service: InvitationService): OpenAPIHono {
  const router = new OpenAPIHono({
    defaultHook(result) {
      if (!result.success) throw organizationErrors.invalidInput;
    },
  });

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/organizations/{id}/invitations",
      summary: "创建邮箱邀请",
      description:
        "创建后该邀请仅发起人与受邀人可见，只有发起人能重发或撤销。" +
        "不能邀请自己的账号邮箱（409 / 422006）；无法核验发起人邮箱时返回 503 / 422007。",
      tags: ["组织邀请"],
      security: [{ BearerAuth: [] }],
      request: {
        params: organizationPathSchema,
        body: jsonBody(createOrganizationInvitationRequestSchema, "受邀邮箱"),
      },
      responses: {
        201: jsonResponse("邀请已创建", createdInvitationSuccessSchema),
        503: jsonResponse("暂时无法核验发起人邮箱", errorResponseSchema),
        ...commonErrors,
      },
    }),
    async (c) => {
      const result = await service.create(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
        c.req.valid("json"),
        c.get("requestId"),
      );
      return c.json(successBody(presentCreatedInvitation(result)), 201);
    },
  );

  router.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/organizations/{id}/invitations",
      summary: "列出我发出的邀请",
      description:
        "邀请具有发起人排他性：只返回当前用户自己发出的邀请，其他成员发出的邀请不可见、不可操作。",
      tags: ["组织邀请"],
      security: [{ BearerAuth: [] }],
      request: { params: organizationPathSchema, query: listOrganizationInvitationsQuerySchema },
      responses: {
        200: jsonResponse("邀请列表", invitationPageSchema),
        ...commonErrors,
      },
    }),
    async (c) => {
      const page = await service.list(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        c.req.valid("param").id,
        c.req.valid("query"),
      );
      return c.json(
        pageBody(
          page.items.map((item) => presentInvitation(item.invitation, item)),
          page.nextCursor,
        ),
        200,
      );
    },
  );

  router.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/organizations/{id}/invitations/{invitationId}/resend",
      summary: "重发邀请",
      description:
        "仅发起人可以重发自己的邀请，他人发出的邀请返回 404。" +
        "受邀邮箱不能与当前重发人的账号邮箱相同（409 / 422006）；无法核验时返回 503 / 422007。",
      tags: ["组织邀请"],
      security: [{ BearerAuth: [] }],
      request: { params: invitationPathSchema },
      responses: {
        201: jsonResponse("新邀请已创建", createdInvitationSuccessSchema),
        503: jsonResponse("暂时无法核验发起人邮箱", errorResponseSchema),
        ...commonErrors,
      },
    }),
    async (c) => {
      const { id, invitationId } = c.req.valid("param");
      const result = await service.resend(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        id,
        invitationId,
        c.get("requestId"),
      );
      return c.json(successBody(presentCreatedInvitation(result)), 201);
    },
  );

  router.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/organizations/{id}/invitations/{invitationId}",
      summary: "撤销邀请",
      description: "仅发起人可以撤销自己发出的邀请，他人发出的邀请返回 404。",
      tags: ["组织邀请"],
      security: [{ BearerAuth: [] }],
      request: { params: invitationPathSchema },
      responses: {
        200: jsonResponse("撤销成功", revokedSuccessSchema),
        ...commonErrors,
      },
    }),
    async (c) => {
      const { id, invitationId } = c.req.valid("param");
      const result = await service.revoke(
        actorFromRequest(c.req.raw, ActorType.HubUser),
        id,
        invitationId,
        c.get("requestId"),
      );
      return c.json(successBody(result), 200);
    },
  );

  return router;
}
