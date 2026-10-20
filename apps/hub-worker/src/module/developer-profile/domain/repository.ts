import type { PageCursor } from "../../shared/domain/pagination";
import type { DeveloperProfile, DeveloperProfilePatch } from "./developer-profile";

export interface DeveloperProfileListQuery {
  limit: number;
  cursor?: PageCursor;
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
}
