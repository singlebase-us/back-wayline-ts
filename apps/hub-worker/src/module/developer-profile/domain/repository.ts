import type { PageCursor } from "../../shared/domain/pagination";
import type { DeveloperProfile } from "./developer-profile";

export interface DeveloperProfileListQuery {
  limit: number;
  cursor?: PageCursor;
}

export interface DeveloperProfileRepository {
  create(profile: DeveloperProfile): Promise<void>;
  findById(id: string): Promise<DeveloperProfile | null>;
  list(query: DeveloperProfileListQuery): Promise<DeveloperProfile[]>;
  update(
    id: string,
    patch: Partial<
      Pick<DeveloperProfile, "name" | "avatarUrl" | "bio" | "technologyStack" | "strengths">
    >,
    updatedAt: Date,
  ): Promise<DeveloperProfile | null>;
}
