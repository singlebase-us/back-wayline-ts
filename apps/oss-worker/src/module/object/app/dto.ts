import { z } from "zod";

const businessCodeSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,62}$/)
  .meta({ example: "avatar" });
export const objectPathSchema = z.string().min(1).max(1024);
export const maxObjectUploadBytes = 10 * 1024 * 1024;

const uploadFileSchema = z
  .instanceof(File)
  .refine((file) => file.size > 0 && file.size <= maxObjectUploadBytes)
  .meta({ type: "string", format: "binary" });

export const uploadObjectFormSchema = z
  .object({
    business_code: businessCodeSchema,
    object_name: z.string().min(1).max(255).optional(),
    compress_image: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => value === "true"),
    upsert: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => value === "true"),
    file: uploadFileSchema,
  })
  .transform(
    ({ business_code: businessCode, object_name: objectName, compress_image, upsert, file }) => ({
      businessCode,
      objectName,
      compressImage: compress_image,
      upsert,
      file,
    }),
  )
  .meta({ id: "UploadObjectForm" });

export const createUploadRequestSchema = z
  .object({
    business_code: businessCodeSchema,
    filename: z.string().min(1).max(255).meta({ example: "avatar.png" }),
    object_name: z
      .string()
      .min(1)
      .max(255)
      .optional()
      .meta({ example: "alice-1bc29b36f623ba82aaf6724fd3b16718" }),
  })
  .transform(({ business_code: businessCode, filename, object_name: objectName }) =>
    objectName === undefined ? { businessCode, filename } : { businessCode, filename, objectName },
  )
  .meta({ id: "CreateUploadRequest" });

export const createDownloadRequestSchema = z
  .object({
    path: objectPathSchema,
    expires_in: z.number().int().positive().optional().meta({ example: 3600 }),
  })
  .transform(({ path, expires_in }) => ({ path, expiresIn: expires_in }))
  .meta({ id: "CreateDownloadRequest" });

export const deleteObjectRequestSchema = z
  .object({ path: objectPathSchema })
  .meta({ id: "DeleteObjectRequest" });

export const objectQuerySchema = z.object({ path: objectPathSchema });

export const objectResponseSchema = z
  .object({ bucket: z.string(), path: z.string(), filename: z.string() })
  .meta({ id: "StorageObject" });

export const uploadResponseSchema = z
  .object({
    object: objectResponseSchema,
    upload_url: z.url(),
    token: z.string(),
    method: z.literal("PUT"),
  })
  .meta({ id: "SignedUpload" });

export const uploadedObjectResponseSchema = z
  .object({ object: objectResponseSchema })
  .meta({ id: "UploadedObject" });

export const downloadResponseSchema = z
  .object({ path: z.string(), signed_url: z.url(), expires_at: z.iso.datetime() })
  .meta({ id: "SignedDownload" });

export const objectMetadataResponseSchema = z
  .object({
    path: z.string(),
    size: z.number().int().nonnegative().nullable(),
    content_type: z.string().nullable(),
    etag: z.string().nullable(),
    created_at: z.string().nullable(),
    updated_at: z.string().nullable(),
  })
  .meta({ id: "ObjectMetadata" });

export type CreateUploadRequest = z.output<typeof createUploadRequestSchema>;
export type UploadObjectForm = z.output<typeof uploadObjectFormSchema>;
export interface UploadObjectRequest {
  businessCode: string;
  objectName?: string;
  compressImage: boolean;
  upsert?: boolean;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}
export type CreateDownloadRequest = z.output<typeof createDownloadRequestSchema>;
export type ObjectResponse = z.output<typeof objectResponseSchema>;
export type UploadResponse = z.output<typeof uploadResponseSchema>;
export type DownloadResponse = z.output<typeof downloadResponseSchema>;
export type ObjectMetadataResponse = z.output<typeof objectMetadataResponseSchema>;
