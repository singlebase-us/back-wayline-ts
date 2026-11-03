import type { Transaction } from "../../module/shared/app/transaction";
import type {
  DeliveryRequestRepositories,
  DeveloperProfileRepositories,
  InvitationRepositories,
  OrganizationRepositories,
  ServicePointRepositories,
  TaskDiscussionRepositories,
  TaskExecutionRepositories,
  TaskGraphRepositories,
} from "../../module/shared/app/transaction";

// 聚合仅在 platform 使用：module 之间继续通过各自窄 seam 交互，避免组合根知识回流模块层。
export type HubRepositories = OrganizationRepositories &
  InvitationRepositories &
  DeveloperProfileRepositories &
  DeliveryRequestRepositories &
  TaskGraphRepositories &
  TaskExecutionRepositories &
  TaskDiscussionRepositories &
  ServicePointRepositories;

export type HubTransaction = Transaction<HubRepositories>;
