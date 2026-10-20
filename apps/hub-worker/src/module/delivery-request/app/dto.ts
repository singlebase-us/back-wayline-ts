import { z } from "zod";
import { pageQuerySchema } from "@wayline/common/pagination";
import { deliveryRequestStatuses } from "../domain/delivery-request";

export const organizationTaskPathSchema = z.object({ id: z.uuid() });
export const taskGroupPathSchema = z.object({ id: z.uuid() });
export const deliveryRequestPathSchema = z.object({ id: z.uuid() });
export const deliveryRequestRevisionPathSchema = z.object({
  id: z.uuid(),
  revisionNumber: z.coerce.number().int().positive(),
});

export const taskGroupSchema = z
  .object({
    id: z.uuid(),
    organization_id: z.uuid(),
    name: z.string().nullable(),
    is_default: z.boolean(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "TaskGroupView" });

export const createTaskGroupRequestSchema = z
  .object({ name: z.string().trim().min(1).max(128) })
  .strict()
  .meta({ id: "CreateTaskGroupRequest" });

export const updateTaskGroupRequestSchema = z
  .object({ name: z.string().trim().min(1).max(128) })
  .strict()
  .meta({ id: "UpdateTaskGroupRequest" });

export const moveDeliveryRequestRequestSchema = z
  .object({ task_group_id: z.uuid() })
  .strict()
  .meta({ id: "MoveDeliveryRequestRequest" });

export const deliveryRequestStatusSchema = z.enum(deliveryRequestStatuses);

export const deliveryRequestSchema = z
  .object({
    id: z.uuid(),
    organization_id: z.uuid(),
    task_group_id: z.uuid(),
    title: z.string(),
    description: z.string(),
    status: deliveryRequestStatusSchema,
    current_revision_number: z.number().int().positive(),
    graph_revision: z.number().int().nonnegative(),
    user_id: z.uuid(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "DeliveryRequestView" });

export const adminDeliveryRequestListItemSchema = deliveryRequestSchema
  .extend({ organization_name: z.string() })
  .meta({ id: "AdminDeliveryRequestListItemView" });

export const createDeliveryRequestRequestSchema = z
  .object({
    task_group_id: z.uuid().optional(),
    title: z.string().trim().min(1).max(255),
    description: z.string().max(20_000).default(""),
  })
  .strict()
  .meta({ id: "CreateDeliveryRequestRequest" });

export const createDeliveryRequestRevisionRequestSchema = z
  .object({
    base_revision_number: z.number().int().positive(),
    title: z.string().trim().min(1).max(255),
    description: z.string().max(20_000),
    change_summary: z.string().trim().min(1).max(1000).optional(),
  })
  .strict()
  .meta({ id: "CreateDeliveryRequestRevisionRequest" });

export const deliveryRequestRevisionSchema = z
  .object({
    id: z.uuid(),
    delivery_request_id: z.uuid(),
    revision_number: z.number().int().positive(),
    title: z.string(),
    description: z.string(),
    change_summary: z.string().nullable(),
    user_id: z.uuid(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "DeliveryRequestRevisionView" });

export const listDeliveryRequestsQuerySchema = pageQuerySchema.extend({
  task_group_id: z.uuid().optional(),
  status: deliveryRequestStatusSchema.optional(),
});

export const listAdminDeliveryRequestsQuerySchema = listDeliveryRequestsQuerySchema.extend({
  id: z.uuid().optional(),
  user_id: z.uuid().optional(),
  organization_id: z.uuid().optional(),
});

export const listRevisionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).optional(),
});

export const updateDeliveryRequestStatusSchema = z
  .object({ status: deliveryRequestStatusSchema })
  .strict()
  .meta({ id: "UpdateDeliveryRequestStatusRequest" });

export type CreateTaskGroupRequest = z.output<typeof createTaskGroupRequestSchema>;
export type UpdateTaskGroupRequest = z.output<typeof updateTaskGroupRequestSchema>;
export type MoveDeliveryRequestRequest = z.output<typeof moveDeliveryRequestRequestSchema>;
export type CreateDeliveryRequestRequest = z.output<typeof createDeliveryRequestRequestSchema>;
export type CreateDeliveryRequestRevisionRequest = z.output<
  typeof createDeliveryRequestRevisionRequestSchema
>;
export type ListDeliveryRequestsRequest = z.output<typeof listAdminDeliveryRequestsQuerySchema>;
export type ListRevisionsRequest = z.output<typeof listRevisionsQuerySchema>;
export type UpdateDeliveryRequestStatusRequest = z.output<typeof updateDeliveryRequestStatusSchema>;
export type TaskGroupView = z.output<typeof taskGroupSchema>;
export type DeliveryRequestView = z.output<typeof deliveryRequestSchema>;
export type AdminDeliveryRequestListItemView = z.output<typeof adminDeliveryRequestListItemSchema>;
export type DeliveryRequestRevisionView = z.output<typeof deliveryRequestRevisionSchema>;
