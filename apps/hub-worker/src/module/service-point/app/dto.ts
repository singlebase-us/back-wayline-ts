import { z } from "zod";
import { pageQuerySchema } from "@wayline/common/pagination";
import { organizationBoundaryQuerySchema } from "../../delivery-request/app/dto";
import { nodeRefPattern } from "../../task-graph/domain/ref";
import {
  ledgerEntryKinds,
  manualEntryKinds,
  maxServicePoints,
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
export const listDeductionsQuerySchema = pageQuerySchema.extend(
  organizationBoundaryQuerySchema.shape,
);
export const adminListDeductionsQuerySchema = pageQuerySchema;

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
    points: z.number().int(),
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
    points: z.number().int(),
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
  .extend({ deducted_points: z.number().int(), deductible: z.boolean() })
  .meta({ id: "ServicePointUsageNode" });

export const usageSchema = z
  .object({
    delivery_request_id: z.uuid(),
    published_version_id: z.uuid(),
    account: servicePointAccountSchema,
    nodes: z.array(usageNodeSchema),
    totals: z.object({
      estimated_minutes: z.number().int(),
      deducted_minutes: z.number().int(),
      deducted_points: z.number().int(),
    }),
  })
  .meta({ id: "ServicePointUsageView" });

export type ListLedgerEntriesRequest = z.output<typeof listLedgerEntriesQuerySchema>;
export type ListDeductionsRequest = z.output<typeof adminListDeductionsQuerySchema>;
export type CreateLedgerEntryRequest = z.output<typeof createLedgerEntryRequestSchema>;
export type CreateDeductionRequest = z.output<typeof createDeductionRequestSchema>;
export type ServicePointAccountView = z.output<typeof servicePointAccountSchema>;
export type LedgerEntryView = z.output<typeof ledgerEntrySchema>;
export type AdminLedgerEntryView = z.output<typeof adminLedgerEntrySchema>;
export type DeductionView = z.output<typeof deductionSchema>;
export type AdminDeductionView = z.output<typeof adminDeductionSchema>;
export type NodeQuotaView = z.output<typeof nodeQuotaSchema>;
export type UsageView = z.output<typeof usageSchema>;
