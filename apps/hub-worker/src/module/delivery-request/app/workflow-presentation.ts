import { z } from "zod";
import { versionPayloadSchema } from "../domain/version-payload";
import type {
  DeliveryRequestVersion,
  DeliveryRequestVersionSummary,
  DeliveryRequestChange,
  EditLease,
} from "../domain/workflow";

const timestamp = z.iso.datetime({ offset: true });

export const versionSchema = z
  .object({
    id: z.uuid(),
    delivery_request_id: z.uuid(),
    version_payload: versionPayloadSchema,
    content_hash: z.string(),
    name: z.string().nullable(),
    description: z.string().nullable(),
    is_autosaved: z.boolean(),
    source_agent_analysis_id: z.uuid().nullable(),
    created_by_type: z.enum(["user", "admin", "agent", "system"]),
    created_by_id: z.uuid().nullable(),
    created_at: timestamp,
  })
  .meta({ id: "DeliveryRequestVersion" });

export const versionSummarySchema = versionSchema
  .omit({ version_payload: true })
  .meta({ id: "DeliveryRequestVersionSummary" });

export const changeSchema = z
  .object({
    id: z.uuid(),
    delivery_request_id: z.uuid(),
    baseline_version_id: z.uuid(),
    candidate_version_id: z.uuid(),
    status: z.enum(["waiting_review", "changes_requested", "applied", "withdrawn"]),
    user_confirmed_version_id: z.uuid().nullable(),
    user_confirmed_at: timestamp.nullable(),
    admin_confirmed_version_id: z.uuid().nullable(),
    admin_confirmed_by: z.uuid().nullable(),
    admin_confirmed_at: timestamp.nullable(),
    feedback: z.string().nullable(),
    lock_version: z.number().int(),
    created_by_type: z.string(),
    created_by_id: z.uuid(),
    updated_by_type: z.string(),
    updated_by_id: z.uuid(),
    applied_at: timestamp.nullable(),
    withdrawn_at: timestamp.nullable(),
    created_at: timestamp,
    updated_at: timestamp,
  })
  .meta({ id: "DeliveryRequestChange" });

export const leaseSchema = z
  .object({
    delivery_request_id: z.uuid(),
    editor_type: z.enum(["user", "admin"]),
    editor_id: z.uuid(),
    lease_token: z.uuid(),
    expires_at: timestamp,
    acquired_at: timestamp,
    updated_at: timestamp,
  })
  .meta({ id: "DeliveryRequestEditLease" });

const node = versionPayloadSchema.shape.graph.shape.nodes.element;
const edge = versionPayloadSchema.shape.graph.shape.edges.element;

export const diffSchema = z
  .object({
    nodes: z.object({
      added: z.array(node),
      removed: z.array(node),
      updated: z.array(z.object({ before: node, after: node })),
    }),
    edges: z.object({
      added: z.array(edge),
      removed: z.array(edge),
      updated: z.array(z.object({ before: edge, after: edge })),
    }),
  })
  .meta({ id: "DeliveryRequestVersionDiff" });

export function presentVersion(v: DeliveryRequestVersion) {
  return {
    id: v.id,
    delivery_request_id: v.deliveryRequestId,
    version_payload: v.versionPayload,
    content_hash: v.contentHash,
    name: v.name,
    description: v.description,
    is_autosaved: v.isAutosaved,
    source_agent_analysis_id: v.sourceAgentAnalysisId,
    created_by_type: v.createdByType,
    created_by_id: v.createdById,
    created_at: v.createdAt.toISOString(),
  };
}

export function presentVersionSummary(v: DeliveryRequestVersionSummary) {
  return {
    id: v.id,
    delivery_request_id: v.deliveryRequestId,
    content_hash: v.contentHash,
    name: v.name,
    description: v.description,
    is_autosaved: v.isAutosaved,
    source_agent_analysis_id: v.sourceAgentAnalysisId,
    created_by_type: v.createdByType,
    created_by_id: v.createdById,
    created_at: v.createdAt.toISOString(),
  };
}

export function presentLease(v: EditLease) {
  return {
    delivery_request_id: v.deliveryRequestId,
    editor_type: v.editorType,
    editor_id: v.editorId,
    lease_token: v.leaseToken,
    expires_at: v.expiresAt.toISOString(),
    acquired_at: v.acquiredAt.toISOString(),
    updated_at: v.updatedAt.toISOString(),
  };
}

export function presentChange(v: DeliveryRequestChange) {
  return {
    id: v.id,
    delivery_request_id: v.deliveryRequestId,
    baseline_version_id: v.baselineVersionId,
    candidate_version_id: v.candidateVersionId,
    status: v.status,
    user_confirmed_version_id: v.userConfirmedVersionId,
    user_confirmed_at: v.userConfirmedAt?.toISOString() ?? null,
    admin_confirmed_version_id: v.adminConfirmedVersionId,
    admin_confirmed_by: v.adminConfirmedBy,
    admin_confirmed_at: v.adminConfirmedAt?.toISOString() ?? null,
    feedback: v.feedback,
    lock_version: v.lockVersion,
    created_by_type: v.createdByType,
    created_by_id: v.createdById,
    updated_by_type: v.updatedByType,
    updated_by_id: v.updatedById,
    applied_at: v.appliedAt?.toISOString() ?? null,
    withdrawn_at: v.withdrawnAt?.toISOString() ?? null,
    created_at: v.createdAt.toISOString(),
    updated_at: v.updatedAt.toISOString(),
  };
}
