import { createAgentWorkflowRouter } from "../../module/delivery-request/controller/agent-workflow-router";
import { ActorType } from "@wayline/common/identity";
import { WorkflowService } from "../../module/delivery-request/service/workflow-service";
import { createWorkflowRouter } from "../../module/delivery-request/controller/workflow-router";
import { OpenAPIHono } from "@hono/zod-openapi";
import { OssClient, type OssTransport } from "@wayline/common/oss-client";
import { createHealthRouter, type ReadinessProbe } from "@wayline/platform/health";
import { accessLog, requestId } from "@wayline/platform/http/middleware";
import { errorResponse } from "@wayline/platform/http/response";
import { createAdminDeveloperProfileRouter } from "../../module/developer-profile/controller/admin-developer-profile-router";
import { createDeveloperProfileRouter } from "../../module/developer-profile/controller/developer-profile-router";
import type { AvatarStorage } from "../../module/developer-profile/domain/avatar-storage";
import { OssAvatarStorage } from "../../module/developer-profile/infra/oss-avatar-storage";
import { DeveloperProfileService } from "../../module/developer-profile/service/developer-profile-service";
import { createAdminDeliveryRequestRouter } from "../../module/delivery-request/controller/admin-delivery-request-router";
import { createDeliveryRequestRouter } from "../../module/delivery-request/controller/delivery-request-router";
import { createOfflineWorkflowRouter } from "../../module/delivery-request/controller/offline-workflow-router";
import { DeliveryRequestService } from "../../module/delivery-request/service/delivery-request-service";
import { DeliveryRequestContextQuery } from "../../module/delivery-request/service/delivery-request-context-query";
import { PostgresReadinessProbe } from "../../module/health/infra/postgres-readiness-probe";
import { createAdminOrganizationRouter } from "../../module/organization/controller/admin-organization-router";
import { createOrganizationRouter } from "../../module/organization/controller/organization-router";
import { createInvitationRouter } from "../../module/organization/controller/invitation-router";
import { createOrganizationInvitationRouter } from "../../module/organization/controller/organization-invitation-router";
import { InvitationService } from "../../module/organization/service/invitation-service";
import { OrganizationService } from "../../module/organization/service/organization-service";
import { createAdminTaskGraphRouter } from "../../module/task-graph/controller/admin-task-graph-router";
import { createTaskGraphRouter } from "../../module/task-graph/controller/task-graph-router";
import { TaskGraphService } from "../../module/task-graph/service/task-graph-service";
import { createAdminTaskExecutionRouter } from "../../module/task-execution/controller/admin-task-execution-router";
import { createTaskExecutionRouter } from "../../module/task-execution/controller/task-execution-router";
import { TaskExecutionService } from "../../module/task-execution/service/task-execution-service";
import { createAdminTaskDiscussionRouter } from "../../module/task-discussion/controller/admin-task-discussion-router";
import { createTaskDiscussionRouter } from "../../module/task-discussion/controller/task-discussion-router";
import { TaskDiscussionService } from "../../module/task-discussion/service/task-discussion-service";
import type { HubTransaction } from "../../module/shared/app/transaction";
import type { CacheStore, OrganizationAccessCache } from "../../module/shared/app/cache";
import type { UserDirectory } from "../../module/organization/domain/user-directory";
import {
  HttpUserDirectory,
  type UserDirectoryTransport,
} from "../../module/organization/infra/http-user-directory";
import { CachedUserDirectory } from "../../module/organization/infra/cached-user-directory";
import {
  createResendEmailSender,
  type ResendEmailTransport,
} from "../../module/organization/infra/resend-email-sender";
import type { InvitationEmailSender } from "../../module/organization/domain/email-delivery";
import { OrganizationAccessCacheAdapter } from "../../module/organization/infra/cached-organization-access";
import { WorkflowVersionCacheAdapter } from "../../module/delivery-request/infra/cached-workflow-store";
import { KvCacheStore } from "../cache/kv-cache-store";
import { PostgresClient } from "../database/postgres-client";
import { PostgresHubTransaction } from "../database/postgres-hub-transaction";

export interface HubBindings {
  HUB_DATABASE: Hyperdrive;
  HUB_OSS_SERVICE: OssTransport;
  HUB_OSS_API_KEY: string;
  HUB_AGENT_API_KEY?: string;
  HUB_CACHE?: KVNamespace;
  HUB_ORG_ACCESS_CACHE_TTL_SECONDS?: string;
  HUB_GRAPH_VERSION_CACHE_TTL_SECONDS?: string;
  /** 用户服务：Cloudflare 用服务绑定，Docker 用 URL；两者都缺时成员视图退化为匿名。 */
  HUB_USER_SERVICE?: UserDirectoryTransport;
  HUB_USER_SERVICE_URL?: string;
  HUB_USER_DIRECTORY_CACHE_TTL_SECONDS?: string;
  /** 邀请邮件投递：三项必须一起出现，否则邀请退回「只复制链接」，不阻塞启动。 */
  HUB_RESEND_API_KEY?: string;
  HUB_RESEND_FROM_EMAIL?: string;
  HUB_INVITE_BASE_URL?: string;
}

interface HubInfrastructureDependencies {
  readiness: ReadinessProbe;
  agentApiKey?: string | undefined;
  transaction: HubTransaction;
  avatarStorage: AvatarStorage;
  organizationAccessCache?: OrganizationAccessCache | undefined;
  userDirectory?: UserDirectory | undefined;
  emailSender?: InvitationEmailSender | undefined;
}

export interface HubServices {
  organizations: OrganizationService;
  invitations: InvitationService;
  developerProfiles: DeveloperProfileService;
  deliveryRequests: DeliveryRequestService;
  deliveryRequestContext: DeliveryRequestContextQuery;
  taskGraphs: TaskGraphService;
  taskExecutions: TaskExecutionService;
  workflow: WorkflowService;
  taskDiscussions: TaskDiscussionService;
}

interface HubServiceDependencies {
  readiness: ReadinessProbe;
  agentApiKey?: string | undefined;
  services: HubServices;
}

export type HubAppDependencies = HubInfrastructureDependencies | HubServiceDependencies;

export function createHubApp(dependencies: HubAppDependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", requestId, accessLog);
  app.onError((error, c) => errorResponse(c, error));
  const services =
    "services" in dependencies
      ? dependencies.services
      : {
          organizations: new OrganizationService(
            dependencies.transaction,
            undefined,
            dependencies.organizationAccessCache,
            dependencies.userDirectory,
          ),
          invitations: new InvitationService(
            dependencies.transaction,
            undefined,
            dependencies.organizationAccessCache,
            dependencies.emailSender,
            dependencies.userDirectory,
          ),
          developerProfiles: new DeveloperProfileService(
            dependencies.transaction,
            dependencies.avatarStorage,
          ),
          deliveryRequests: new DeliveryRequestService(dependencies.transaction),
          deliveryRequestContext: new DeliveryRequestContextQuery(dependencies.transaction),
          workflow: new WorkflowService(dependencies.transaction),
          taskGraphs: new TaskGraphService(dependencies.transaction),
          taskExecutions: new TaskExecutionService(dependencies.transaction),
          taskDiscussions: new TaskDiscussionService(dependencies.transaction),
        };
  app.route("/", createHealthRouter({ readiness: dependencies.readiness }));
  app.route("/", createOrganizationRouter(services.organizations));
  app.route("/", createAdminOrganizationRouter(services.organizations));
  app.route("/", createOrganizationInvitationRouter(services.invitations));
  app.route("/", createInvitationRouter(services.invitations));
  app.route("/", createDeveloperProfileRouter(services.developerProfiles));
  app.route("/", createAdminDeveloperProfileRouter(services.developerProfiles));
  app.route("/", createDeliveryRequestRouter(services.deliveryRequests));
  app.route("/", createAdminDeliveryRequestRouter(services.deliveryRequests));
  app.route("/", createOfflineWorkflowRouter(services.deliveryRequestContext, services.workflow));
  app.route("/", createAgentWorkflowRouter(services.workflow, dependencies.agentApiKey));
  app.route("/", createWorkflowRouter(services.workflow, ActorType.HubUser));
  app.route("/", createWorkflowRouter(services.workflow, ActorType.AdminUser));
  app.route("/", createTaskGraphRouter(services.taskGraphs));
  app.route("/", createAdminTaskGraphRouter(services.taskGraphs));
  app.route("/", createTaskExecutionRouter(services.taskExecutions));
  app.route("/", createAdminTaskExecutionRouter(services.taskExecutions));
  app.route("/", createTaskDiscussionRouter(services.taskDiscussions));
  app.route("/", createAdminTaskDiscussionRouter(services.taskDiscussions));
  return app;
}

let cached: { key: string; app: OpenAPIHono } | undefined;

/** Cloudflare 服务绑定只看 host 之外的路由，URL 本身不需要可达。 */
const hubUserInternalBaseUrl = "https://user.internal/";

export async function fetchHubWorker(
  request: Request,
  env: HubBindings,
  executionContext: ExecutionContext,
): Promise<Response> {
  const key = [
    env.HUB_DATABASE.connectionString,
    env.HUB_OSS_API_KEY,
    env.HUB_AGENT_API_KEY,
    env.HUB_ORG_ACCESS_CACHE_TTL_SECONDS,
    env.HUB_GRAPH_VERSION_CACHE_TTL_SECONDS,
    env.HUB_USER_SERVICE_URL,
    env.HUB_USER_DIRECTORY_CACHE_TTL_SECONDS,
    env.HUB_RESEND_API_KEY,
    env.HUB_RESEND_FROM_EMAIL,
    env.HUB_INVITE_BASE_URL,
  ].join("\0");
  if (!cached || cached.key !== key) {
    const database = new PostgresClient(env.HUB_DATABASE.connectionString);
    const cacheStore = env.HUB_CACHE ? new KvCacheStore(env.HUB_CACHE) : undefined;
    const organizationAccessCache = cacheStore
      ? new OrganizationAccessCacheAdapter(
          cacheStore,
          cacheTtlSeconds(env.HUB_ORG_ACCESS_CACHE_TTL_SECONDS, 60),
        )
      : undefined;
    const workflowVersionCache = cacheStore
      ? new WorkflowVersionCacheAdapter(
          cacheStore,
          cacheTtlSeconds(env.HUB_GRAPH_VERSION_CACHE_TTL_SECONDS, 86_400),
        )
      : undefined;
    const userDirectory = createUserDirectory(env, cacheStore);
    const emailTransport: ResendEmailTransport = { fetch: (request) => globalThis.fetch(request) };
    const emailSender = createResendEmailSender(emailTransport, {
      apiKey: env.HUB_RESEND_API_KEY,
      fromEmail: env.HUB_RESEND_FROM_EMAIL,
      inviteBaseUrl: env.HUB_INVITE_BASE_URL,
    });
    cached = {
      key,
      app: createHubApp({
        agentApiKey: env.HUB_AGENT_API_KEY,
        readiness: new PostgresReadinessProbe(database),
        transaction: new PostgresHubTransaction(database, {
          organizationAccess: organizationAccessCache,
          workflowVersions: workflowVersionCache,
        }),
        avatarStorage: new OssAvatarStorage(
          new OssClient(env.HUB_OSS_SERVICE, env.HUB_OSS_API_KEY),
        ),
        organizationAccessCache,
        userDirectory,
        emailSender,
      }),
    };
  }
  return await cached.app.fetch(request, env, executionContext);
}

function createUserDirectory(
  env: HubBindings,
  cacheStore: CacheStore | undefined,
): UserDirectory | undefined {
  const transport: UserDirectoryTransport | undefined =
    env.HUB_USER_SERVICE ??
    (env.HUB_USER_SERVICE_URL ? { fetch: (request) => globalThis.fetch(request) } : undefined);
  if (!transport) return undefined;
  const directory = new HttpUserDirectory(
    transport,
    env.HUB_USER_SERVICE_URL ?? hubUserInternalBaseUrl,
  );
  return cacheStore
    ? new CachedUserDirectory(
        directory,
        cacheStore,
        cacheTtlSeconds(env.HUB_USER_DIRECTORY_CACHE_TTL_SECONDS, 600),
      )
    : directory;
}

function cacheTtlSeconds(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 60 ? parsed : fallback;
}
