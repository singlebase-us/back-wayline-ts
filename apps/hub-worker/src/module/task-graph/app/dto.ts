import { z } from "zod";
import { nodeRefPattern } from "../domain/ref";
import { taskNodeStatuses, taskPriorities } from "../domain/task-graph";
export const nodeRefSchema = z.string().regex(nodeRefPattern);
export const graphPathSchema = z.object({ id: z.uuid() });
export const executionPathSchema = graphPathSchema.extend({ nodeRef: nodeRefSchema });
export const executionPatchSchema = z
  .object({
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
  .refine((value) => Object.keys(value).length > 0);
export type ExecutionInput = z.output<typeof executionPatchSchema>;
export const graphDocumentSchema = z
  .object({
    schema_version: z.literal("graph-document/v2"),
    graph_type: z.literal("task-graph/v1"),
    graph_id: z.uuid(),
    published_version_id: z.uuid(),
    nodes: z.array(
      z.object({
        ref: nodeRefSchema,
        type: z.enum(["task", "summary"]),
        attributes: z.record(z.string(), z.unknown()),
        metadata: z.object({ comment_count: z.number().int() }),
      }),
    ),
    edges: z.array(
      z.object({
        ref: z.string(),
        source: nodeRefSchema,
        target: nodeRefSchema,
        attributes: z.object({}),
      }),
    ),
  })
  .meta({ id: "TaskGraphDocument" });
export type GraphDocument = z.output<typeof graphDocumentSchema>;
