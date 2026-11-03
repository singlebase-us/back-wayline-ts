import { z } from "zod";
import { versionPayloadSchema } from "../domain/version-payload";

const versionInputShape = {
  expected_current_version_id: z.uuid(),
  payload: versionPayloadSchema,
  name: z.string().max(255).optional(),
  description: z.string().max(20000).optional(),
  is_autosaved: z.boolean().default(false),
};

export const saveVersionSchema = z
  .object({
    ...versionInputShape,
    lease_token: z.uuid(),
  })
  .strict();
export const agentSaveVersionSchema = z
  .object({
    ...versionInputShape,
    source_agent_analysis_id: z.uuid(),
  })
  .strict();
const payloadSourceSchema = z
  .object({ type: z.literal("payload"), payload: versionPayloadSchema })
  .strict();
const historicalVersionSourceSchema = z
  .object({ type: z.literal("version"), version_id: z.uuid() })
  .strict();
const versionSubmissionShape = {
  expected_current_version_id: z.uuid(),
  name: z.string().max(255).optional(),
  description: z.string().max(20000).optional(),
};
export const offlineVersionSubmissionSchema = z
  .object({ ...versionSubmissionShape, source: payloadSourceSchema })
  .strict()
  .meta({ id: "OfflineVersionSubmission" });
/** Admin CLI 无 Lease 提交：完整 payload，或以同一需求的历史 Version 生成新的 Current。 */
export const adminVersionSubmissionSchema = z
  .object({
    ...versionSubmissionShape,
    source: z.discriminatedUnion("type", [payloadSourceSchema, historicalVersionSourceSchema]),
  })
  .strict()
  .meta({ id: "AdminVersionSubmission" });
export const restoreVersionSchema = saveVersionSchema.pick({
  expected_current_version_id: true,
  lease_token: true,
});
export const leaseTokenSchema = z.object({ lease_token: z.uuid() }).strict();
export const createChangeSchema = z
  .object({ candidate_version_id: z.uuid(), expected_published_version_id: z.uuid() })
  .strict();
export const changeCommandSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("confirm"),
      expected_lock_version: z.number().int().nonnegative(),
      candidate_version_id: z.uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("request_changes"),
      expected_lock_version: z.number().int().nonnegative(),
      feedback: z.string().trim().min(1).max(20000),
    })
    .strict(),
  z
    .object({
      action: z.literal("replace_candidate"),
      expected_lock_version: z.number().int().nonnegative(),
      candidate_version_id: z.uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("withdraw"),
      expected_lock_version: z.number().int().nonnegative(),
    })
    .strict(),
]);
export type SaveVersionInput =
  z.output<typeof saveVersionSchema> | z.output<typeof agentSaveVersionSchema>;
export const userChangeCommandSchema = z.discriminatedUnion("action", [
  changeCommandSchema.options[0],
  changeCommandSchema.options[1],
  changeCommandSchema.options[2],
  changeCommandSchema.options[3],
]);
export type CreateChangeInput = z.output<typeof createChangeSchema>;
export type ChangeCommand = z.output<typeof changeCommandSchema>;
export type OfflineVersionSubmission = z.output<typeof offlineVersionSubmissionSchema>;
/** Service 接受的提交来源全集；User 路由只放行其中的 payload 来源。 */
export type VersionSubmission = z.output<typeof adminVersionSubmissionSchema>;
