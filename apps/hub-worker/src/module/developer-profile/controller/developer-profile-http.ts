import type { DeveloperProfileView } from "../app/dto";
import type { AvatarUpload } from "../domain/avatar-storage";
import type { DeveloperProfile } from "../domain/developer-profile";

export function presentDeveloperProfile(profile: DeveloperProfile): DeveloperProfileView {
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

export function presentDeveloperAvatarUpload(upload: AvatarUpload): { avatar_uri: string } {
  return { avatar_uri: upload.uri };
}
