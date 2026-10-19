import { z } from "zod";
import type { Page, PageRequest } from "../../shared/app/pagination";
import { developerProfileLimits, type DeveloperProfile } from "../domain/developer-profile";

const profileRequestFields = {
  name: z.string().min(1).max(developerProfileLimits.name),
  avatar_url: z.union([z.url().max(developerProfileLimits.avatarUrl), z.null()]).optional(),
  bio: z.string().max(developerProfileLimits.description).optional(),
  technology_stack: z.string().max(developerProfileLimits.description).optional(),
  strengths: z.string().max(developerProfileLimits.description).optional(),
};

export const developerProfileSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    avatar_url: z.url().nullable(),
    bio: z.string(),
    technology_stack: z.string(),
    strengths: z.string(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "DeveloperProfileView" });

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

export type CreateDeveloperProfileRequest = z.output<typeof createDeveloperProfileRequestSchema>;
export type UpdateDeveloperProfileRequest = z.output<typeof updateDeveloperProfileRequestSchema>;
export type ListDeveloperProfilesRequest = PageRequest;
export type DeveloperProfilePage = Page<DeveloperProfile>;
export type DeveloperProfileView = z.output<typeof developerProfileSchema>;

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
