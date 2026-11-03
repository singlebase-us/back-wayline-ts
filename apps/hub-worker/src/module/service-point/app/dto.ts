import { z } from "zod";
import { pageQuerySchema } from "@wayline/common/pagination";
import { nodeRefPattern } from "../../task-graph/domain/ref";
import {
  ledgerEntryKinds,
  manualEntryKinds,
  maxServicePoints,
  notDeductibleReasons,
  serviceRateTypes,
} from "../domain/service-point";

const nodeRefSchema = z.string().regex(nodeRefPattern);
const timestampSchema = z.iso.datetime({ offset: true });
const noteSchema = z.string().trim().max(2000);

export const resourcePathSchema = z.object({ id: z.uuid() });
export const taskNodeServicePointPathSchema = z.object({ id: z.uuid(), nodeRef: nodeRefSchema });

export const listLedgerEntriesQuerySchema = pageQuerySchema.extend({
  kind: z.enum(ledgerEntryKinds).optional(),
});
export const listDeductionsQuerySchema = pageQuerySchema;

export const createLedgerEntryRequestSchema = z
  .object({
    kind: z.enum(manualEntryKinds),
    points: z.number().int().min(-maxServicePoints).max(maxServicePoints),
    note: noteSchema.min(1),
    expected_lock_version: z.number().int().min(0),
  })
  .strict()
  .meta({ id: "CreateServicePointLedgerEntryRequest" });

export const createDeductionRequestSchema = z
  .object({
    work_minutes: z.number().int().min(1).max(maxServicePoints),
    rate_type: z.enum(serviceRateTypes),
    note: noteSchema.optional(),
    expected_lock_version: z.number().int().min(0),
  })
  .strict()
  .meta({ id: "CreateServicePointDeductionRequest" });

export const servicePointAccountSchema = z
  .object({
    organization_id: z.uuid(),
    balance_points: z.number().int(),
    lock_version: z.number().int(),
    updated_at: timestampSchema.nullable(),
  })
  .meta({ id: "ServicePointAccountView" });

export const ledgerEntrySchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(ledgerEntryKinds),
    points: z.number().int().meta({
      description:
        "带符号的点数（1 点 = 1 分钟）：grant 为正，task_deduction 为负，adjustment 可正可负",
    }),
    delivery_request_id: z.uuid().nullable(),
    node_ref: nodeRefSchema.nullable(),
    work_minutes: z.number().int().nullable(),
    rate_type: z.enum(serviceRateTypes).nullable(),
    multiplier_bp: z.number().int().nullable(),
    note: z.string(),
    created_at: timestampSchema,
  })
  .meta({ id: "ServicePointLedgerEntryView" });

export const adminLedgerEntrySchema = ledgerEntrySchema
  .extend({ actor_admin_user_id: z.uuid() })
  .meta({ id: "AdminServicePointLedgerEntryView" });

export const deductionSchema = z
  .object({
    id: z.uuid(),
    delivery_request_id: z.uuid(),
    node_ref: nodeRefSchema,
    work_minutes: z.number().int(),
    rate_type: z.enum(serviceRateTypes),
    multiplier_bp: z.number().int(),
    points: z.number().int().meta({
      description: "本次扣除的点数，与流水一致为负数：-ceil(work_minutes × multiplier_bp / 10000)",
    }),
    note: z.string(),
    created_at: timestampSchema,
  })
  .meta({ id: "ServicePointDeductionView" });

export const adminDeductionSchema = deductionSchema
  .extend({ actor_admin_user_id: z.uuid() })
  .meta({ id: "AdminServicePointDeductionView" });

export const nodeQuotaSchema = z
  .object({
    node_ref: nodeRefSchema,
    estimated_minutes: z.number().int().nullable(),
    deducted_minutes: z.number().int(),
    remaining_minutes: z.number().int().nullable(),
  })
  .meta({ id: "ServicePointNodeQuota" });

export const ledgerEntryResultSchema = z
  .object({ account: servicePointAccountSchema, entry: adminLedgerEntrySchema })
  .meta({ id: "ServicePointLedgerEntryResult" });

export const deductionResultSchema = z
  .object({
    account: servicePointAccountSchema,
    deduction: adminDeductionSchema,
    node: nodeQuotaSchema,
  })
  .meta({ id: "ServicePointDeductionResult" });

export const usageNodeSchema = nodeQuotaSchema
  .extend({
    deducted_points: z.number().int().meta({ description: "该节点累计已扣点数，以正数表示" }),
    deductible: z.boolean().meta({ description: "当前是否还能继续扣除（不考虑组织余额）" }),
    not_deductible_reason: z.enum(notDeductibleReasons).nullable().meta({
      description:
        "不可扣除的原因：no_estimate 为正式版本中预估为空，quota_exhausted 为累计扣除已达到或超过当前预估；可扣除时为 null",
    }),
  })
  .meta({ id: "ServicePointUsageNode" });

export const usageSchema = z
  .object({
    delivery_request_id: z.uuid(),
    published_version_id: z.uuid(),
    account: servicePointAccountSchema,
    nodes: z.array(usageNodeSchema),
    totals: z
      .object({
        estimated_minutes: z.number().int(),
        deducted_minutes: z.number().int(),
        deducted_points: z.number().int(),
      })
      .meta({
        description:
          "estimated_minutes 只统计 nodes 中当前正式版本的 task 节点；deducted_* 统计该需求的全部扣除，包含已从正式版本删除的节点，因此可能大于 nodes 各行之和。点数以正数表示",
      }),
  })
  .meta({ id: "ServicePointUsageView" });

export type ListLedgerEntriesRequest = z.output<typeof listLedgerEntriesQuerySchema>;
export type ListDeductionsRequest = z.output<typeof listDeductionsQuerySchema>;
export type CreateLedgerEntryRequest = z.output<typeof createLedgerEntryRequestSchema>;
export type CreateDeductionRequest = z.output<typeof createDeductionRequestSchema>;
export type ServicePointAccountView = z.output<typeof servicePointAccountSchema>;
export type LedgerEntryView = z.output<typeof ledgerEntrySchema>;
export type AdminLedgerEntryView = z.output<typeof adminLedgerEntrySchema>;
export type DeductionView = z.output<typeof deductionSchema>;
export type AdminDeductionView = z.output<typeof adminDeductionSchema>;
export type NodeQuotaView = z.output<typeof nodeQuotaSchema>;
export type UsageView = z.output<typeof usageSchema>;
