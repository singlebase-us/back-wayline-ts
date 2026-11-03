import type {
  AdminDeductionView,
  AdminLedgerEntryView,
  DeductionView,
  LedgerEntryView,
  NodeQuotaView,
  ServicePointAccountView,
  UsageView,
} from "../app/dto";
import { isPersistedAccount, type ServicePointAccount } from "../domain/service-point";
import type { LedgerEntryRow } from "../domain/store";
import type { NodeQuota, ServicePointUsage } from "../service/service-point-service";

export function presentAccount(account: ServicePointAccount): ServicePointAccountView {
  return {
    organization_id: account.organizationId,
    balance_points: account.balancePoints,
    lock_version: account.lockVersion,
    updated_at: isPersistedAccount(account) ? account.updatedAt.toISOString() : null,
  };
}

export function presentLedgerEntry({ entry, nodeRef }: LedgerEntryRow): LedgerEntryView {
  return {
    id: entry.id,
    kind: entry.kind,
    points: entry.points,
    delivery_request_id: entry.deliveryRequestId,
    node_ref: nodeRef,
    work_minutes: entry.workMinutes,
    rate_type: entry.rateType,
    multiplier_bp: entry.multiplierBp,
    note: entry.note,
    created_at: entry.createdAt.toISOString(),
  };
}

export function presentAdminLedgerEntry(row: LedgerEntryRow): AdminLedgerEntryView {
  return { ...presentLedgerEntry(row), actor_admin_user_id: row.entry.actorAdminUserId };
}

/** 扣费记录只来自 task_deduction 行，任务字段必然存在。 */
export function presentDeduction({ entry, nodeRef }: LedgerEntryRow): DeductionView {
  return {
    id: entry.id,
    delivery_request_id: entry.deliveryRequestId!,
    node_ref: nodeRef!,
    work_minutes: entry.workMinutes!,
    rate_type: entry.rateType!,
    multiplier_bp: entry.multiplierBp!,
    points: entry.points,
    note: entry.note,
    created_at: entry.createdAt.toISOString(),
  };
}

export function presentAdminDeduction(row: LedgerEntryRow): AdminDeductionView {
  return { ...presentDeduction(row), actor_admin_user_id: row.entry.actorAdminUserId };
}

export function presentNodeQuota(node: NodeQuota): NodeQuotaView {
  return {
    node_ref: node.nodeRef,
    estimated_minutes: node.estimatedMinutes,
    deducted_minutes: node.deductedMinutes,
    remaining_minutes: node.remainingMinutes,
  };
}

export function presentUsage(usage: ServicePointUsage): UsageView {
  return {
    delivery_request_id: usage.deliveryRequestId,
    published_version_id: usage.publishedVersionId,
    account: presentAccount(usage.account),
    nodes: usage.nodes.map((node) => ({
      ...presentNodeQuota(node),
      deducted_points: node.deductedPoints,
      deductible: node.deductible,
      not_deductible_reason: node.notDeductibleReason,
    })),
    totals: {
      estimated_minutes: usage.totals.estimatedMinutes,
      deducted_minutes: usage.totals.deductedMinutes,
      deducted_points: usage.totals.deductedPoints,
    },
  };
}
