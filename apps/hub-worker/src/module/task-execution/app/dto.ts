import { z } from "zod";
import { nodeRefPattern } from "../../task-graph/domain/ref";
import { organizationBoundaryQuerySchema } from "../../delivery-request/app/dto";
import { taskNodeStatuses, taskPriorities } from "../domain/task-execution";

export const executionPathSchema = z.object({
  id: z.uuid(),
  nodeRef: z.string().regex(nodeRefPattern),
});
export const executionGraphPathSchema = z.object({ id: z.uuid() });
const versionProjectionQueryShape = { version_id: z.uuid().optional() };
export const executionGraphQuerySchema = z.object(versionProjectionQueryShape);
export const userExecutionGraphQuerySchema = organizationBoundaryQuerySchema.extend(
  versionProjectionQueryShape,
);

export const executionPatchSchema = z
  .object({
    expected_lock_version: z.number().int().min(0),
    status: z.enum(taskNodeStatuses).optional(),
    priority: z.enum(taskPriorities).optional(),
    planned_start_at: z.iso.datetime({ offset: true }).nullable().optional(),
    assignee_developer_profile_ids: z
      .array(z.uuid())
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).some((key) => key !== "expected_lock_version"));

export const executionNodeSchema = z.object({
  node_ref: z.string().regex(nodeRefPattern),
  status: z.enum(taskNodeStatuses),
  priority: z.enum(taskPriorities),
  planned_start_at: z.iso.datetime({ offset: true }).nullable(),
  assignee_developer_profile_ids: z.array(z.uuid()),
  lock_version: z.number().int().min(0),
  updated_at: z.iso.datetime({ offset: true }),
});

export const executionDocumentSchema = z
  .object({
    schema_version: z.literal("task-execution-document/v1"),
    delivery_request_id: z.uuid(),
    nodes: z.array(executionNodeSchema),
  })
  .meta({ id: "TaskExecutionDocument" });

export type ExecutionPatchInput = z.output<typeof executionPatchSchema>;
export type ExecutionNodeDocument = z.output<typeof executionNodeSchema>;
export type ExecutionDocument = z.output<typeof executionDocumentSchema>;
