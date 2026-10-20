import { z } from "zod";
import { edgeRefPattern, nodeRefPattern } from "../domain/ref";
import {
  estimateSources,
  taskNodeDescriptionMaxLength,
  taskNodeStatuses,
  taskPriorities,
} from "../domain/task-graph";

export const nodeRefSchema = z.string().regex(nodeRefPattern);
const edgeRefSchema = z.string().regex(edgeRefPattern);
const localNodeRefSchema = z.string().regex(/^\$node_[A-Za-z0-9_-]{1,48}$/);
const localEdgeRefSchema = z.string().regex(/^\$edge_[A-Za-z0-9_-]{1,48}$/);
const assigneeDeveloperProfileIdsSchema = z
  .array(z.uuid())
  .max(20)
  .refine((ids) => new Set(ids).size === ids.length, "assignee Developer IDs must be unique");

export const graphPathSchema = z.object({ id: z.uuid() });
export const graphMutationPathSchema = z.object({ id: z.uuid(), mutationId: z.uuid() });

const taskAttributesSchema = z
  .object({
    title: z.string().trim().min(1).max(255),
    description: z.string().trim().min(1).max(taskNodeDescriptionMaxLength),
    status: z.enum(taskNodeStatuses),
    priority: z.enum(taskPriorities),
    assignee_developer_profile_ids: assigneeDeveloperProfileIdsSchema,
    planned_start_at: z.iso.datetime({ offset: true }).nullable(),
    estimated_minutes: z.number().int().nonnegative().nullable(),
    estimate_source: z.enum(estimateSources).nullable(),
  })
  .strict()
  .refine(
    (value) => (value.estimated_minutes === null) === (value.estimate_source === null),
    "estimated_minutes and estimate_source must both be null or both be set",
  );

const summaryAttributesSchema = z.object({ title: z.string().trim().min(1).max(255) }).strict();

const mutableNodeAttributesSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    description: z.string().trim().min(1).max(taskNodeDescriptionMaxLength).optional(),
    status: z.enum(taskNodeStatuses).optional(),
    priority: z.enum(taskPriorities).optional(),
    assignee_developer_profile_ids: assigneeDeveloperProfileIdsSchema.optional(),
    planned_start_at: z.iso.datetime({ offset: true }).nullable().optional(),
    estimated_minutes: z.number().int().nonnegative().nullable().optional(),
    estimate_source: z.enum(estimateSources).nullable().optional(),
  })
  .strict();

const unsetNodeAttributeSchema = z.enum([
  "planned_start_at",
  "estimated_minutes",
  "estimate_source",
]);

const operationBase = { op_id: z.string().trim().min(1).max(64) };

const createNodeOperationSchema = z.discriminatedUnion("node_type", [
  z
    .object({
      ...operationBase,
      op: z.literal("create_node"),
      local_ref: localNodeRefSchema,
      node_type: z.literal("task"),
      attributes: taskAttributesSchema,
    })
    .strict(),
  z
    .object({
      ...operationBase,
      op: z.literal("create_node"),
      local_ref: localNodeRefSchema,
      node_type: z.literal("summary"),
      attributes: summaryAttributesSchema,
    })
    .strict(),
]);

const graphOperationSchema = z.discriminatedUnion("op", [
  createNodeOperationSchema,
  z
    .object({
      ...operationBase,
      op: z.literal("update_node"),
      node_ref: nodeRefSchema,
      set_attributes: mutableNodeAttributesSchema,
      unset_attributes: z.array(unsetNodeAttributeSchema).max(3),
    })
    .strict(),
  z.object({ ...operationBase, op: z.literal("delete_node"), node_ref: nodeRefSchema }).strict(),
  z
    .object({
      ...operationBase,
      op: z.literal("create_edge"),
      local_ref: localEdgeRefSchema,
      source_ref: z.union([nodeRefSchema, localNodeRefSchema]),
      target_ref: z.union([nodeRefSchema, localNodeRefSchema]),
      attributes: z.object({}).strict(),
    })
    .strict(),
  z
    .object({
      ...operationBase,
      op: z.literal("update_edge"),
      edge_ref: edgeRefSchema,
      set_attributes: z.object({}).strict(),
      unset_attributes: z.array(z.string()).max(0),
    })
    .strict(),
  z.object({ ...operationBase, op: z.literal("delete_edge"), edge_ref: edgeRefSchema }).strict(),
]);

export const graphMutationRequestSchema = z
  .object({
    schema_version: z.literal("graph-mutation/v1"),
    graph_type: z.literal("task-graph/v1"),
    graph_id: z.uuid(),
    base_revision: z.number().int().nonnegative(),
    mutation_id: z.uuid(),
    summary: z.string().trim().min(1).max(1000),
    operations: z.array(graphOperationSchema).min(1).max(200),
  })
  .strict()
  .meta({ id: "TaskGraphMutationRequest" });

export const graphNodeSchema = z
  .object({
    ref: nodeRefSchema,
    type: z.enum(["task", "summary"]),
    attributes: z.record(z.string(), z.unknown()),
    metadata: z.object({ comment_count: z.number().int().nonnegative() }),
  })
  .meta({ id: "GraphNode" });

export const graphEdgeSchema = z
  .object({
    ref: edgeRefSchema,
    source: nodeRefSchema,
    target: nodeRefSchema,
    attributes: z.record(z.string(), z.unknown()),
  })
  .meta({ id: "GraphEdge" });

export const graphDocumentSchema = z
  .object({
    schema_version: z.literal("graph-document/v1"),
    graph_type: z.literal("task-graph/v1"),
    graph_id: z.uuid(),
    revision: z.number().int().nonnegative(),
    nodes: z.array(graphNodeSchema),
    edges: z.array(graphEdgeSchema),
  })
  .meta({ id: "TaskGraphDocument" });

export const graphMutationResultSchema = z
  .object({
    mutation_id: z.uuid(),
    graph_id: z.uuid(),
    previous_revision: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
    created_refs: z.object({
      nodes: z.record(z.string(), nodeRefSchema),
      edges: z.record(z.string(), edgeRefSchema),
    }),
  })
  .meta({ id: "TaskGraphMutationResult" });

export const graphMutationPreviewSchema = z
  .object({
    valid: z.literal(true),
    graph_id: z.uuid(),
    base_revision: z.number().int().nonnegative(),
    resulting_revision: z.number().int().positive(),
    diff: z.object({
      created_nodes: z.array(localNodeRefSchema),
      updated_nodes: z.array(nodeRefSchema),
      deleted_nodes: z.array(nodeRefSchema),
      created_edges: z.array(localEdgeRefSchema),
      updated_edges: z.array(edgeRefSchema),
      deleted_edges: z.array(edgeRefSchema),
    }),
  })
  .meta({ id: "TaskGraphMutationPreview" });

export const taskGraphDraftSchema = z
  .object({
    delivery_request_id: z.uuid(),
    base_graph_revision: z.number().int().nonnegative(),
    mutation: graphMutationRequestSchema,
    created_by_admin_id: z.uuid(),
    updated_by_admin_id: z.uuid(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "TaskGraphDraft" });

export const taskGraphDraftPreviewSchema = graphMutationPreviewSchema
  .extend({ graph: graphDocumentSchema })
  .meta({ id: "TaskGraphDraftPreview" });

export const taskGraphDraftDeleteResultSchema = z
  .object({ delivery_request_id: z.uuid() })
  .meta({ id: "TaskGraphDraftDeleteResult" });

export type GraphMutationRequest = z.output<typeof graphMutationRequestSchema>;
export type GraphOperation = GraphMutationRequest["operations"][number];
export type GraphDocument = z.output<typeof graphDocumentSchema>;
export type GraphMutationResult = z.output<typeof graphMutationResultSchema>;
export type GraphMutationPreview = z.output<typeof graphMutationPreviewSchema>;
export type TaskGraphDraftView = z.output<typeof taskGraphDraftSchema>;
export type TaskGraphDraftPreview = z.output<typeof taskGraphDraftPreviewSchema>;
