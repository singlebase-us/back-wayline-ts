import { z } from "@hono/zod-openapi";
import type { DeveloperProfile } from "../domain/developer-profile";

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
  .openapi("DeveloperProfileView");

export function presentDeveloperProfile(profile: DeveloperProfile) {
  return {
    id: profile.id,
    name: profile.name,
    avatar_url: profile.avatarUrl,
    bio: profile.bio,
    technology_stack: profile.technologyStack,
    strengths: profile.strengths,
    created_at: profile.createdAt.toISOString(),
    updated_at: profile.updatedAt.toISOString(),
  };
}
