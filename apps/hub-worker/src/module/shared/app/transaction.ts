import type { AuditRepository } from "../../audit/domain/repository";
import type { DeliveryRequestRepository } from "../../delivery-request/domain/repository";
import type { DeveloperEligibility } from "../../developer-profile/domain/eligibility";
import type { DeveloperProfileRepository } from "../../developer-profile/domain/repository";
import type { OrganizationAccessPolicy } from "../../organization/domain/access";
import type {
  InvitationRepository,
  OrganizationRepository,
} from "../../organization/domain/repository";
import type { WorkflowStore } from "../../delivery-request/domain/workflow-store";
import type { TaskExecutionStore } from "../../task-execution/domain/store";
import type { TaskDiscussionStore } from "../../task-discussion/domain/store";
import type { ServicePointStore } from "../../service-point/domain/store";

export interface Transaction<Repositories> {
  run<T>(operation: (repositories: Repositories) => Promise<T>): Promise<T>;
}

interface AuditedRepositories {
  audits: AuditRepository;
}

export interface OrganizationRepositories extends AuditedRepositories {
  organizations: OrganizationRepository;
}

export interface InvitationRepositories extends AuditedRepositories {
  organizations: OrganizationRepository;
  invitations: InvitationRepository;
}

export interface DeveloperProfileRepositories extends AuditedRepositories {
  developerProfiles: DeveloperProfileRepository;
}

export interface DeliveryRequestRepositories extends AuditedRepositories {
  organizationAccess: OrganizationAccessPolicy;
  deliveryRequests: DeliveryRequestRepository;
  workflow: WorkflowStore;
}

export interface TaskGraphRepositories extends AuditedRepositories {
  organizationAccess: OrganizationAccessPolicy;
  taskExecutions: TaskExecutionStore;
  deliveryRequests: DeliveryRequestRepository;
  workflow: WorkflowStore;
}

export interface TaskExecutionRepositories extends AuditedRepositories {
  organizationAccess: OrganizationAccessPolicy;
  developerEligibility: DeveloperEligibility;
  taskExecutions: TaskExecutionStore;
  deliveryRequests: DeliveryRequestRepository;
  workflow: WorkflowStore;
}

export interface TaskDiscussionRepositories extends AuditedRepositories {
  organizationAccess: OrganizationAccessPolicy;
  developerEligibility: DeveloperEligibility;
  taskDiscussions: TaskDiscussionStore;
}

export interface ServicePointRepositories extends AuditedRepositories {
  organizationAccess: OrganizationAccessPolicy;
  deliveryRequests: DeliveryRequestRepository;
  workflow: WorkflowStore;
  servicePoints: ServicePointStore;
}

export type WorkflowRepositories = DeliveryRequestRepositories & TaskGraphRepositories;
export type WorkflowTransaction = Transaction<WorkflowRepositories>;
export type DeliveryRequestContextTransaction = Transaction<
  OrganizationRepositories & DeliveryRequestRepositories
>;

export type OrganizationTransaction = Transaction<OrganizationRepositories>;
export type InvitationTransaction = Transaction<InvitationRepositories>;
export type DeveloperProfileTransaction = Transaction<DeveloperProfileRepositories>;
export type DeliveryRequestTransaction = Transaction<DeliveryRequestRepositories>;
export type TaskGraphTransaction = Transaction<TaskGraphRepositories>;
export type TaskExecutionTransaction = Transaction<TaskExecutionRepositories>;
export type TaskDiscussionTransaction = Transaction<TaskDiscussionRepositories>;
export type ServicePointTransaction = Transaction<ServicePointRepositories>;
