import { type ActorContext, ActorType } from "@wayline/common/identity";
import { paginateByCursor, type Page } from "@wayline/common/pagination";
import type { AuditEvent } from "../../audit/domain/audit-event";
import type { DeliveryRequest } from "../../delivery-request/domain/delivery-request";
import type { OrganizationBoundary } from "../../shared/app/context";
import type {
  ServicePointRepositories,
  ServicePointTransaction,
} from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import type {
  CreateDeductionRequest,
  CreateLedgerEntryRequest,
  ListDeductionsRequest,
  ListLedgerEntriesRequest,
} from "../app/dto";
import { servicePointErrors as errors } from "../domain/error";
import {
  emptyAccount,
  planDeduction,
  planManualEntry,
  remainingMinutes,
  type ServicePointAccount,
  type ServicePointLedgerEntry,
} from "../domain/service-point";
import type { LedgerEntryQuery, LedgerEntryRow } from "../domain/store";

export interface NodeQuota {
  nodeRef: string;
  estimatedMinutes: number | null;
  deductedMinutes: number;
  remainingMinutes: number | null;
}

export interface LedgerEntryResult {
  account: ServicePointAccount;
  entry: LedgerEntryRow;
}

export interface DeductionResult {
  account: ServicePointAccount;
  deduction: LedgerEntryRow;
  node: NodeQuota;
}

export interface UsageNode extends NodeQuota {
  deductedPoints: number;
  deductible: boolean;
}

export interface ServicePointUsage {
  deliveryRequestId: string;
  publishedVersionId: string;
  account: ServicePointAccount;
  nodes: UsageNode[];
  totals: { estimatedMinutes: number; deductedMinutes: number; deductedPoints: number };
}

export class ServicePointService {
  constructor(
    private readonly transaction: ServicePointTransaction,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getAccount(actor: ActorContext | null, organizationId: string) {
    const authenticated = requireActor(actor);
    requireUuid(organizationId);
    return await this.transaction.run(async (repos) => {
      await authorizeOrganization(repos, authenticated, organizationId);
      return (
        (await repos.servicePoints.findAccount(organizationId)) ?? emptyAccount(organizationId)
      );
    });
  }

  async listEntries(
    actor: ActorContext | null,
    organizationId: string,
    input: ListLedgerEntriesRequest,
  ): Promise<Page<LedgerEntryRow>> {
    const authenticated = requireActor(actor);
    requireUuid(organizationId);
    return await this.transaction.run(async (repos) => {
      await authorizeOrganization(repos, authenticated, organizationId);
      return await this.page(repos, input, {
        organizationId,
        ...(input.kind ? { kind: input.kind } : {}),
      });
    });
  }

  /** 充值或调整：不关联任务，必须填写备注。 */
  async createEntry(
    actor: ActorContext | null,
    organizationId: string,
    input: CreateLedgerEntryRequest,
    requestId: string,
  ): Promise<LedgerEntryResult> {
    const admin = requireActor(actor, ActorType.AdminUser);
    requireUuid(organizationId);
    return await this.transaction.run(async (repos) => {
      await authorizeOrganization(repos, admin, organizationId);
      const now = this.now();
      const account = await lockAccount(repos, organizationId, input.expected_lock_version, now);
      const balanceAfter = planManualEntry(input.kind, input.points, account.balancePoints);
      const entry: ServicePointLedgerEntry = {
        id: crypto.randomUUID(),
        organizationId,
        kind: input.kind,
        points: input.points,
        deliveryRequestId: null,
        taskNodeId: null,
        workMinutes: null,
        rateType: null,
        multiplierBp: null,
        note: input.note,
        actorAdminUserId: admin.id,
        createdAt: now,
      };
      const updated = await commit(repos, account, entry, balanceAfter, now);
      await repos.audits.append(
        auditEvent(admin, `service_point.${input.kind}_created`, entry, requestId, {
          kind: input.kind,
          points: input.points,
          balance_after: balanceAfter,
        }),
      );
      return { account: updated, entry: { entry, nodeRef: null } };
    });
  }

  /** 以正式版本中的节点预估 X 为上限人工扣除，sum(Y) ≤ X 且余额不为负。 */
  async deduct(
    actor: ActorContext | null,
    deliveryRequestId: string,
    nodeRef: string,
    input: CreateDeductionRequest,
    requestId: string,
  ): Promise<DeductionResult> {
    const admin = requireActor(actor, ActorType.AdminUser);
    requireUuid(deliveryRequestId);
    return await this.transaction.run(async (repos) => {
      const request = await findRequest(repos, admin, deliveryRequestId, {});
      const identity = await repos.servicePoints.findNodeIdentity(deliveryRequestId, nodeRef);
      if (!identity) throw errors.notFound;
      const published = await repos.workflow.findVersion(
        deliveryRequestId,
        request.publishedVersionId,
      );
      if (!published) throw errors.notFound;
      const node = published.versionPayload.graph.nodes.find((item) => item.ref === nodeRef);
      if (!node || node.type !== "task" || node.attributes.estimated_minutes === null)
        throw errors.nodeNotDeductible;
      const estimatedMinutes = node.attributes.estimated_minutes;

      const now = this.now();
      const account = await lockAccount(
        repos,
        request.organizationId,
        input.expected_lock_version,
        now,
      );
      const plan = planDeduction({
        estimatedMinutes,
        deductedMinutes: await repos.servicePoints.sumDeductedMinutes(identity.id),
        workMinutes: input.work_minutes,
        rateType: input.rate_type,
        balancePoints: account.balancePoints,
      });
      const entry: ServicePointLedgerEntry = {
        id: crypto.randomUUID(),
        organizationId: request.organizationId,
        kind: "task_deduction",
        points: -plan.points,
        deliveryRequestId,
        taskNodeId: identity.id,
        workMinutes: input.work_minutes,
        rateType: input.rate_type,
        multiplierBp: plan.multiplierBp,
        note: input.note ?? "",
        actorAdminUserId: admin.id,
        createdAt: now,
      };
      const updated = await commit(repos, account, entry, plan.balanceAfter, now);
      await repos.audits.append(
        auditEvent(admin, "service_point.task_deducted", entry, requestId, {
          delivery_request_id: deliveryRequestId,
          node_ref: nodeRef,
          published_version_id: request.publishedVersionId,
          estimated_minutes: estimatedMinutes,
          work_minutes: input.work_minutes,
          rate_type: input.rate_type,
          multiplier_bp: plan.multiplierBp,
          points: entry.points,
          deducted_minutes_after: plan.deductedMinutesAfter,
          balance_after: plan.balanceAfter,
        }),
      );
      return {
        account: updated,
        deduction: { entry, nodeRef },
        node: {
          nodeRef,
          estimatedMinutes,
          deductedMinutes: plan.deductedMinutesAfter,
          remainingMinutes: remainingMinutes(estimatedMinutes, plan.deductedMinutesAfter),
        },
      };
    });
  }

  /** 需求扣费记录；传入 nodeRef 时只看该节点，已从正式版本删除的节点仍可查询。 */
  async listDeductions(
    actor: ActorContext | null,
    deliveryRequestId: string,
    nodeRef: string | undefined,
    input: ListDeductionsRequest,
    boundary: OrganizationBoundary = {},
  ): Promise<Page<LedgerEntryRow>> {
    const authenticated = requireActor(actor);
    requireUuid(deliveryRequestId);
    requireBoundary(boundary);
    return await this.transaction.run(async (repos) => {
      await findRequest(repos, authenticated, deliveryRequestId, boundary);
      if (nodeRef === undefined) {
        return await this.page(repos, input, { deliveryRequestId, kind: "task_deduction" });
      }
      const identity = await repos.servicePoints.findNodeIdentity(deliveryRequestId, nodeRef);
      if (!identity) throw errors.notFound;
      return await this.page(repos, input, { taskNodeId: identity.id, kind: "task_deduction" });
    });
  }

  /** 正式版本各 task 节点的 X、已扣与剩余；合计的已扣包含已删除节点上的历史扣除。 */
  async getUsage(
    actor: ActorContext | null,
    deliveryRequestId: string,
    boundary: OrganizationBoundary = {},
  ): Promise<ServicePointUsage> {
    const authenticated = requireActor(actor);
    requireUuid(deliveryRequestId);
    requireBoundary(boundary);
    return await this.transaction.run(async (repos) => {
      const request = await findRequest(repos, authenticated, deliveryRequestId, boundary);
      const published = await repos.workflow.findVersion(
        deliveryRequestId,
        request.publishedVersionId,
      );
      if (!published) throw errors.notFound;
      const totalsByNode = await repos.servicePoints.sumDeductionsByNode(deliveryRequestId);
      const nodes: UsageNode[] = published.versionPayload.graph.nodes.flatMap((node) => {
        if (node.type !== "task") return [];
        const estimatedMinutes = node.attributes.estimated_minutes;
        const deducted = totalsByNode.get(node.ref) ?? { minutes: 0, points: 0 };
        const remaining = remainingMinutes(estimatedMinutes, deducted.minutes);
        return [
          {
            nodeRef: node.ref,
            estimatedMinutes,
            deductedMinutes: deducted.minutes,
            remainingMinutes: remaining,
            deductedPoints: deducted.points,
            deductible: remaining !== null && remaining > 0,
          },
        ];
      });
      const deductions = [...totalsByNode.values()];
      return {
        deliveryRequestId,
        publishedVersionId: request.publishedVersionId,
        account:
          (await repos.servicePoints.findAccount(request.organizationId)) ??
          emptyAccount(request.organizationId),
        nodes,
        totals: {
          estimatedMinutes: nodes.reduce((sum, node) => sum + (node.estimatedMinutes ?? 0), 0),
          deductedMinutes: deductions.reduce((sum, total) => sum + total.minutes, 0),
          deductedPoints: deductions.reduce((sum, total) => sum + total.points, 0),
        },
      };
    });
  }

  private async page(
    repos: ServicePointRepositories,
    input: ListDeductionsRequest,
    filter: Omit<LedgerEntryQuery, "limit" | "cursor">,
  ): Promise<Page<LedgerEntryRow>> {
    return await paginateByCursor({
      request: input,
      invalidInput: errors.invalidInput,
      load: (query) => repos.servicePoints.listEntries({ ...filter, ...query }),
      cursorOf: (row) => ({ createdAt: row.entry.createdAt, id: row.entry.id }),
    });
  }
}

/** Admin 只要求组织存在；Hub User 还需要成员身份，非成员与不存在统一返回 404。 */
async function authorizeOrganization(
  repos: ServicePointRepositories,
  actor: ActorContext,
  organizationId: string,
): Promise<void> {
  const allowed =
    actor.type === ActorType.HubUser
      ? await repos.organizationAccess.hasMembership(organizationId, actor.id)
      : await repos.organizationAccess.exists(organizationId);
  if (!allowed) throw errors.notFound;
}

async function findRequest(
  repos: ServicePointRepositories,
  actor: ActorContext,
  deliveryRequestId: string,
  boundary: OrganizationBoundary,
): Promise<DeliveryRequest> {
  const request = await repos.deliveryRequests.findDeliveryRequest(deliveryRequestId);
  if (
    !request ||
    (boundary.expectedOrganizationId && request.organizationId !== boundary.expectedOrganizationId)
  )
    throw errors.notFound;
  await authorizeOrganization(repos, actor, request.organizationId);
  return request;
}

async function lockAccount(
  repos: ServicePointRepositories,
  organizationId: string,
  expectedLockVersion: number,
  now: Date,
): Promise<ServicePointAccount> {
  const account = await repos.servicePoints.lockAccount(organizationId, now);
  if (account.lockVersion !== expectedLockVersion) throw errors.conflict;
  return account;
}

async function commit(
  repos: ServicePointRepositories,
  account: ServicePointAccount,
  entry: ServicePointLedgerEntry,
  balanceAfter: number,
  now: Date,
): Promise<ServicePointAccount> {
  const updated: ServicePointAccount = {
    ...account,
    balancePoints: balanceAfter,
    lockVersion: account.lockVersion + 1,
    updatedAt: now,
  };
  await repos.servicePoints.appendEntry(entry);
  await repos.servicePoints.updateAccount(updated);
  return updated;
}

function requireActor(actor: ActorContext | null, expectedType?: ActorType): ActorContext {
  if (!actor || !isUuid(actor.id)) throw errors.authenticationRequired;
  if (expectedType !== undefined && actor.type !== expectedType) throw errors.forbidden;
  return actor;
}

function requireUuid(value: string): void {
  if (!isUuid(value)) throw errors.invalidInput;
}

function requireBoundary(boundary: OrganizationBoundary): void {
  if (boundary.expectedOrganizationId) requireUuid(boundary.expectedOrganizationId);
}

function auditEvent(
  actor: ActorContext,
  action: string,
  entry: ServicePointLedgerEntry,
  requestId: string,
  changes: Record<string, unknown>,
): AuditEvent {
  return {
    id: crypto.randomUUID(),
    actorType: actor.type,
    actorId: actor.id,
    action,
    resourceType: "service_point_ledger_entry",
    resourceId: entry.id,
    organizationId: entry.organizationId,
    requestId,
    changes,
    createdAt: entry.createdAt,
  };
}
