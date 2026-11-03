import { integer, pgSchema, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { servicePointErrors as errors } from "./error";

/** 1 Service Point = 1 分钟；所有点数与工时都是整数分钟。 */
export const serviceRateTypes = ["workday", "weekend"] as const;
export const manualEntryKinds = ["grant", "adjustment"] as const;
export const ledgerEntryKinds = [...manualEntryKinds, "task_deduction"] as const;

export type ServiceRateType = (typeof serviceRateTypes)[number];
export type ManualEntryKind = (typeof manualEntryKinds)[number];
export type LedgerEntryKind = (typeof ledgerEntryKinds)[number];

/** 倍率以基点表示（10000 = ×1.0），由服务端维护；Admin 只能提交 rate_type。 */
export const serviceRateMultipliersBp: Readonly<Record<ServiceRateType, number>> = {
  workday: 10_000,
  weekend: 15_000,
};

/** 余额与单条点数都落在 PostgreSQL INTEGER 内。 */
export const maxServicePoints = 2_147_483_647;

const hubSchema = pgSchema("hub");

export const servicePointAccounts = hubSchema.table("service_point_accounts", {
  organizationId: uuid("organization_id").primaryKey(),
  balancePoints: integer("balance_points").notNull().default(0),
  lockVersion: integer("lock_version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const servicePointLedgerEntries = hubSchema.table("service_point_ledger_entries", {
  id: uuid("id").primaryKey(),
  organizationId: uuid("organization_id").notNull(),
  kind: varchar("kind", { length: 32 }).$type<LedgerEntryKind>().notNull(),
  points: integer("points").notNull(),
  deliveryRequestId: uuid("delivery_request_id"),
  taskNodeId: uuid("task_node_id"),
  workMinutes: integer("work_minutes"),
  rateType: varchar("rate_type", { length: 32 }).$type<ServiceRateType>(),
  multiplierBp: integer("multiplier_bp"),
  note: text("note").notNull().default(""),
  actorAdminUserId: uuid("actor_admin_user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export type ServicePointAccount = typeof servicePointAccounts.$inferSelect;
export type ServicePointLedgerEntry = typeof servicePointLedgerEntries.$inferSelect;

/** 组织尚无账户行时的只读视图：余额 0、lock_version 0，首次写入时才落库。 */
export function emptyAccount(organizationId: string): ServicePointAccount {
  const epoch = new Date(0);
  return { organizationId, balancePoints: 0, lockVersion: 0, createdAt: epoch, updatedAt: epoch };
}

export function isPersistedAccount(account: ServicePointAccount): boolean {
  return account.lockVersion > 0;
}

/** 扣除点数 = ceil(Y × 倍率)，用整数运算避免浮点误差。 */
export function deductionPoints(workMinutes: number, multiplierBp: number): number {
  return Math.floor((workMinutes * multiplierBp + 9_999) / 10_000);
}

export const notDeductibleReasons = ["no_estimate", "quota_exhausted"] as const;
export type NotDeductibleReason = (typeof notDeductibleReasons)[number];

/** 节点不可扣除的原因；可扣除时为 null。 */
export function notDeductibleReason(
  estimatedMinutes: number | null,
  deductedMinutes: number,
): NotDeductibleReason | null {
  if (estimatedMinutes === null) return "no_estimate";
  return deductedMinutes >= estimatedMinutes ? "quota_exhausted" : null;
}

/** 节点剩余额度；X 为空时不可扣除，已扣超出当前 X 时显示为 0。 */
export function remainingMinutes(estimatedMinutes: number | null, deductedMinutes: number) {
  return estimatedMinutes === null ? null : Math.max(0, estimatedMinutes - deductedMinutes);
}

export interface DeductionPlanInput {
  estimatedMinutes: number | null;
  deductedMinutes: number;
  workMinutes: number;
  rateType: ServiceRateType;
  balancePoints: number;
}

export interface DeductionPlan {
  multiplierBp: number;
  points: number;
  balanceAfter: number;
  deductedMinutesAfter: number;
}

/** 校验 sum(Y) ≤ X 与余额不为负，返回本次扣除的点数和扣后状态。 */
export function planDeduction(input: DeductionPlanInput): DeductionPlan {
  if (input.estimatedMinutes === null) throw errors.nodeNotDeductible;
  if (!Number.isSafeInteger(input.workMinutes) || input.workMinutes < 1) throw errors.invalidInput;
  const deductedMinutesAfter = input.deductedMinutes + input.workMinutes;
  if (deductedMinutesAfter > input.estimatedMinutes) {
    throw errors.taskQuotaExceeded.withDetails({
      estimated_minutes: input.estimatedMinutes,
      deducted_minutes: input.deductedMinutes,
      remaining_minutes: Math.max(0, input.estimatedMinutes - input.deductedMinutes),
      work_minutes: input.workMinutes,
    });
  }
  const multiplierBp = serviceRateMultipliersBp[input.rateType];
  const points = deductionPoints(input.workMinutes, multiplierBp);
  if (points > input.balancePoints) {
    throw errors.insufficientBalance.withDetails({
      required_points: points,
      balance_points: input.balancePoints,
    });
  }
  return {
    multiplierBp,
    points,
    balanceAfter: input.balancePoints - points,
    deductedMinutesAfter,
  };
}

/** 充值必须为正、调整不能为 0；结果余额必须落在 [0, INTEGER 上限]。 */
export function planManualEntry(
  kind: ManualEntryKind,
  points: number,
  balancePoints: number,
): number {
  if (!Number.isSafeInteger(points) || points === 0) throw errors.invalidInput;
  if (kind === "grant" && points < 0) throw errors.invalidInput;
  const balanceAfter = balancePoints + points;
  if (balanceAfter < 0) {
    throw errors.insufficientBalance.withDetails({
      required_points: -points,
      balance_points: balancePoints,
    });
  }
  if (balanceAfter > maxServicePoints) throw errors.invalidInput;
  return balanceAfter;
}
