import { z } from "zod";
import { pageQuerySchema } from "@wayline/common/pagination";
import { nodeRefPattern } from "../../task-graph/domain/ref";
import { organizationBoundaryQuerySchema } from "../../delivery-request/app/dto";
import { taskDiscussionErrors } from "../domain/error";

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

export const maxNodeRefsPerBatch = 100;

export const listCommentsByNodesQuerySchema = z
  .object({
    node_refs: z
      .string()
      .min(1)
      .max(62 * maxNodeRefsPerBatch),
  })
  .extend(organizationBoundaryQuerySchema.shape);

export type ListCommentsByNodesRequest = z.output<typeof listCommentsByNodesQuerySchema>;

/** 查询串里是逗号分隔的节点引用；校验规则与单节点路径参数保持一致。 */
export function parseNodeRefs(value: string): string[] {
  const refs = [
    ...new Set(
      value
        .split(",")
        .map((ref) => ref.trim())
        .filter(Boolean),
    ),
  ];
  if (refs.length === 0 || refs.length > maxNodeRefsPerBatch)
    throw taskDiscussionErrors.invalidInput;
  if (!refs.every((ref) => nodeRefPattern.test(ref))) throw taskDiscussionErrors.invalidInput;
  return refs;
}

export const commentAuthorSchema = z
  .object({ id: z.uuid(), name: z.string(), avatar_uri: z.string().nullable() })
  .meta({ id: "TaskCommentAuthor" });

export const taskNodeCommentWithAuthorSchema = taskNodeCommentSchema
  .extend({ developer_profile: commentAuthorSchema })
  .meta({ id: "TaskNodeCommentWithAuthorView" });

export const nodeCommentsBatchSchema = z
  .object({
    items: z.array(
      z.object({
        node_ref: nodeRefSchema,
        comments: z.array(taskNodeCommentWithAuthorSchema),
      }),
    ),
  })
  .meta({ id: "TaskNodeCommentsBatch" });

export type NodeCommentsBatchView = z.output<typeof nodeCommentsBatchSchema>;
export type TaskNodeCommentWithAuthorView = z.output<typeof taskNodeCommentWithAuthorSchema>;

export type CreateTaskNodeCommentRequest = z.output<typeof createTaskNodeCommentRequestSchema>;
export type ListCommentsRequest = z.output<typeof listCommentsQuerySchema>;
export type TaskNodeCommentView = z.output<typeof taskNodeCommentSchema>;
