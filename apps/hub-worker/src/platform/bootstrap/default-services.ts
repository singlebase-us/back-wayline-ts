import { DeliveryRequestContextQuery } from "../../module/delivery-request/service/delivery-request-context-query";
import { DeliveryRequestService } from "../../module/delivery-request/service/delivery-request-service";
import { WorkflowService } from "../../module/delivery-request/service/workflow-service";
import { DeveloperProfileService } from "../../module/developer-profile/service/developer-profile-service";
import { InvitationService } from "../../module/organization/service/invitation-service";
import { OrganizationService } from "../../module/organization/service/organization-service";
import { TaskDiscussionService } from "../../module/task-discussion/service/task-discussion-service";
import { ServicePointService } from "../../module/service-point/service/service-point-service";
import { TaskExecutionService } from "../../module/task-execution/service/task-execution-service";
import { TaskGraphService } from "../../module/task-graph/service/task-graph-service";
import type { AvatarStorage } from "../../module/developer-profile/domain/avatar-storage";
import type { InvitationEmailSender } from "../../module/organization/domain/email-delivery";
import type { UserDirectory } from "../../module/organization/domain/user-directory";
import type { OrganizationAccessCache } from "../../module/shared/app/cache";
import type { HubTransaction } from "../database/hub-repositories";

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
  servicePoints: ServicePointService;
}

export interface HubInfrastructureServices {
  transaction: HubTransaction;
  avatarStorage: AvatarStorage;
  organizationAccessCache?: OrganizationAccessCache | undefined;
  userDirectory?: UserDirectory | undefined;
  emailSender?: InvitationEmailSender | undefined;
}

/** 生产装配：把基础设施 seam 变成各模块用例服务；测试直接用 HubServiceDependencies 注入点。 */
export function createDefaultHubServices(dependencies: HubInfrastructureServices): HubServices {
  return {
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
    servicePoints: new ServicePointService(dependencies.transaction),
  };
}
