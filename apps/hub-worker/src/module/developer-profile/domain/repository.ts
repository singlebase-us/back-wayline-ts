import type { PageCursor } from "@wayline/common/pagination";
import type { DeveloperProfile, DeveloperProfilePatch } from "./developer-profile";

export interface DeveloperProfileListQuery {
  limit: number;
  cursor?: PageCursor;
  query?: string;
}

export interface SoftDeleteDeveloperProfileResult {
  profile: DeveloperProfile;
  changed: boolean;
}

export interface DeveloperProfileRepository {
  create(profile: DeveloperProfile): Promise<void>;
  findById(id: string): Promise<DeveloperProfile | null>;
  findByIds(ids: string[]): Promise<DeveloperProfile[]>;
  list(query: DeveloperProfileListQuery): Promise<DeveloperProfile[]>;
  update(
    id: string,
    patch: DeveloperProfilePatch,
    updatedAt: Date,
  ): Promise<DeveloperProfile | null>;
  softDelete(id: string, updatedAt: Date): Promise<SoftDeleteDeveloperProfileResult | null>;
}
