import { z } from "zod";
import { pageQuerySchema } from "@wayline/common/pagination";
import { deliveryRequestStatuses } from "../domain/delivery-request";

export const organizationTaskPathSchema = z.object({ id: z.uuid() });
export const taskGroupPathSchema = z.object({ id: z.uuid() });
export const deliveryRequestPathSchema = z.object({ id: z.uuid() });
export const organizationDeliveryRequestPathSchema = z.object({
  organizationId: z.uuid(),
  deliveryRequestId: z.uuid(),
});
export const organizationBoundaryQuerySchema = z.object({ organization_id: z.uuid().optional() });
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
    current_version_id: z.uuid(),
    published_version_id: z.uuid(),
    lock_version: z.number().int().nonnegative(),
    user_id: z.uuid(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "DeliveryRequestView" });

export const openChangeSummarySchema = z
  .object({
    id: z.uuid(),
    status: z.enum(["waiting_review", "changes_requested"]),
    user_confirmed: z.boolean(),
    admin_confirmed: z.boolean(),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "OpenChangeSummaryView" });

export const deliveryRequestListItemSchema = deliveryRequestSchema
  .extend({ open_change: openChangeSummarySchema.nullable() })
  .meta({ id: "DeliveryRequestListItemView" });

export const adminDeliveryRequestListItemSchema = deliveryRequestListItemSchema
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

export const listDeliveryRequestsQuerySchema = pageQuerySchema.extend({
  task_group_id: z.uuid().optional(),
  status: deliveryRequestStatusSchema.optional(),
});

export const listAdminDeliveryRequestsQuerySchema = listDeliveryRequestsQuerySchema.extend({
  id: z.uuid().optional(),
  user_id: z.uuid().optional(),
  organization_id: z.uuid().optional(),
  change_status: z.enum(["open", "waiting_review", "changes_requested"]).optional(),
});

export const updateDeliveryRequestStatusSchema = z
  .object({
    status: deliveryRequestStatusSchema,
    expected_lock_version: z.number().int().nonnegative(),
  })
  .strict()
  .meta({ id: "UpdateDeliveryRequestStatusRequest" });

export const updateDeliveryRequestContentSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    description: z.string().max(20_000).optional(),
    expected_lock_version: z.number().int().nonnegative(),
  })
  .strict()
  .refine((value) => value.title !== undefined || value.description !== undefined)
  .meta({ id: "UpdateDeliveryRequestContentRequest" });

export type CreateTaskGroupRequest = z.output<typeof createTaskGroupRequestSchema>;
export type UpdateTaskGroupRequest = z.output<typeof updateTaskGroupRequestSchema>;
export type MoveDeliveryRequestRequest = z.output<typeof moveDeliveryRequestRequestSchema>;
export type CreateDeliveryRequestRequest = z.output<typeof createDeliveryRequestRequestSchema>;
export type ListDeliveryRequestsRequest = z.output<typeof listAdminDeliveryRequestsQuerySchema>;
export type UpdateDeliveryRequestStatusRequest = z.output<typeof updateDeliveryRequestStatusSchema>;
export type UpdateDeliveryRequestContentRequest = z.output<
  typeof updateDeliveryRequestContentSchema
>;
export type TaskGroupView = z.output<typeof taskGroupSchema>;
export type DeliveryRequestView = z.output<typeof deliveryRequestSchema>;
export type DeliveryRequestListItemView = z.output<typeof deliveryRequestListItemSchema>;
export type AdminDeliveryRequestListItemView = z.output<typeof adminDeliveryRequestListItemSchema>;
