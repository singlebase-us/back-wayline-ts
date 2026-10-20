import { z } from "zod";
import { pageQuerySchema, type Page, type PageRequest } from "@wayline/common/pagination";
import { isAvatarUri } from "../domain/avatar";
import { developerProfileLimits, type DeveloperProfile } from "../domain/developer-profile";

const avatarUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(developerProfileLimits.avatarUrl)
  .refine(isHttpUrl);

const profileRequestFields = {
  name: z.string().min(1).max(developerProfileLimits.name),
  avatar_url: z.union([avatarUrlSchema, z.null()]).optional(),
  bio: z.string().max(developerProfileLimits.description).optional(),
  technology_stack: z.string().max(developerProfileLimits.description).optional(),
  strengths: z.string().max(developerProfileLimits.description).optional(),
};

export const developerProfileSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    avatar_uri: z.string().max(developerProfileLimits.avatarUrl).nullable(),
    bio: z.string(),
    technology_stack: z.string(),
    strengths: z.string(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "DeveloperProfileView" });

export const maxBatchDeveloperProfileIds = 200;

export const batchGetDeveloperProfilesRequestSchema = z
  .object({
    ids: z.array(z.uuid()).min(1).max(maxBatchDeveloperProfileIds),
  })
  .strict()
  .transform(({ ids }) => ({ ids: [...new Set(ids)] }))
  .meta({ id: "BatchGetDeveloperProfilesRequest" });

export const developerProfileBatchSchema = z
  .object({ items: z.array(developerProfileSchema) })
  .meta({ id: "DeveloperProfileBatch" });

export const createDeveloperProfileRequestSchema = z
  .object(profileRequestFields)
  .strict()
  .transform((input) => ({
    name: input.name,
    ...toOptionalDeveloperProfileRequest(input),
  }))
  .meta({ id: "CreateDeveloperProfileRequest" });

export const updateDeveloperProfileRequestSchema = z
  .object({ ...profileRequestFields, name: z.string().optional() })
  .strict()
  .refine((value) => Object.keys(value).length > 0)
  .transform(toOptionalDeveloperProfileRequest)
  .meta({ id: "UpdateDeveloperProfileRequest" });

export const maxAvatarUploadBytes = 10 * 1024 * 1024;

export const uploadDeveloperAvatarFormSchema = z
  .object({
    file: z
      .instanceof(File)
      .refine((file) => file.size > 0 && file.size <= maxAvatarUploadBytes)
      .meta({ type: "string", format: "binary" }),
  })
  .meta({ id: "UploadDeveloperAvatarForm" });

export const setDeveloperAvatarRequestSchema = z
  .object({
    avatar_uri: z.string().trim().min(1).max(developerProfileLimits.avatarUrl).refine(isAvatarUri),
  })
  .transform(({ avatar_uri: avatarUri }) => ({ avatarUri }))
  .meta({ id: "SetDeveloperAvatarRequest" });

export const developerAvatarUploadResponseSchema = z
  .object({ avatar_uri: z.string().max(developerProfileLimits.avatarUrl) })
  .meta({ id: "DeveloperAvatarUploadResponse" });

export const listAdminDeveloperProfilesQuerySchema = pageQuerySchema
  .extend({ q: z.string().trim().min(1).max(developerProfileLimits.name).optional() })
  .transform(({ q, ...query }) => ({
    ...query,
    ...(q === undefined ? {} : { query: q }),
  }));

export const deletedDeveloperProfileSchema = z
  .object({ id: z.uuid() })
  .meta({ id: "DeletedDeveloperProfile" });

export type CreateDeveloperProfileRequest = z.output<typeof createDeveloperProfileRequestSchema>;
export type UpdateDeveloperProfileRequest = z.output<typeof updateDeveloperProfileRequestSchema>;
export type BatchGetDeveloperProfilesRequest = z.output<
  typeof batchGetDeveloperProfilesRequestSchema
>;
export type ListDeveloperProfilesRequest = PageRequest;
export type ListAdminDeveloperProfilesRequest = z.output<
  typeof listAdminDeveloperProfilesQuerySchema
>;
export type DeveloperProfilePage = Page<DeveloperProfile>;
export type DeveloperProfileView = z.output<typeof developerProfileSchema>;
export type SetDeveloperAvatarRequest = z.output<typeof setDeveloperAvatarRequestSchema>;

function toOptionalDeveloperProfileRequest(input: {
  name?: string | undefined;
  avatar_url?: string | null | undefined;
  bio?: string | undefined;
  technology_stack?: string | undefined;
  strengths?: string | undefined;
}) {
  return {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.avatar_url !== undefined ? { avatarUrl: input.avatar_url } : {}),
    ...(input.bio !== undefined ? { bio: input.bio } : {}),
    ...(input.technology_stack !== undefined ? { technologyStack: input.technology_stack } : {}),
    ...(input.strengths !== undefined ? { strengths: input.strengths } : {}),
  };
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
