import type { DeveloperProfile } from "../domain/developer-profile";

export interface CreateDeveloperProfileRequest {
  name: string;
  avatarUrl?: string | null;
  bio?: string;
  technologyStack?: string;
  strengths?: string;
}

export interface UpdateDeveloperProfileRequest {
  name?: string;
  avatarUrl?: string | null;
  bio?: string;
  technologyStack?: string;
  strengths?: string;
}

export interface ListDeveloperProfilesRequest {
  limit: number;
  cursor?: string;
}

export interface DeveloperProfilePage {
  items: DeveloperProfile[];
  nextCursor: string | null;
}
