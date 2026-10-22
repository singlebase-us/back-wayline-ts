import { z } from "zod";
import { pageQuerySchema } from "@wayline/common/pagination";
import { nodeRefPattern } from "../../task-graph/domain/ref";

const nodeRefSchema = z.string().regex(nodeRefPattern);

export const taskNodeCommentPathSchema = z.object({ id: z.uuid(), nodeRef: nodeRefSchema });

export const createTaskNodeCommentRequestSchema = z
  .object({ developer_profile_id: z.uuid(), content: z.string().trim().min(1).max(10_000) })
  .strict()
  .meta({ id: "CreateTaskNodeCommentRequest" });

export const taskNodeCommentSchema = z
  .object({
    id: z.uuid(),
    node_ref: nodeRefSchema,
    developer_profile_id: z.uuid(),
    content: z.string(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "TaskNodeCommentView" });

export const listCommentsQuerySchema = pageQuerySchema;

export type CreateTaskNodeCommentRequest = z.output<typeof createTaskNodeCommentRequestSchema>;
export type ListCommentsRequest = z.output<typeof listCommentsQuerySchema>;
export type TaskNodeCommentView = z.output<typeof taskNodeCommentSchema>;
