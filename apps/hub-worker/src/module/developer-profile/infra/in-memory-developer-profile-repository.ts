import { beforeCursor, comparePage, type HubState } from "../../shared/infra/in-memory-hub-state";
import type { DeveloperProfile, DeveloperProfilePatch } from "../domain/developer-profile";
import type { DeveloperProfileListQuery, DeveloperProfileRepository } from "../domain/repository";

export class InMemoryDeveloperProfileRepository implements DeveloperProfileRepository {
  constructor(private readonly state: HubState) {}

  async create(profile: DeveloperProfile): Promise<void> {
    this.state.developerProfiles.push(structuredClone(profile));
  }

  async findById(id: string): Promise<DeveloperProfile | null> {
    const profile = this.state.developerProfiles.find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    return profile ? structuredClone(profile) : null;
  }

  async findByIds(ids: string[]): Promise<DeveloperProfile[]> {
    const requestedIds = new Set(ids);
    return this.state.developerProfiles
      .filter((profile) => requestedIds.has(profile.id) && !profile.isDeleted)
      .map((profile) => structuredClone(profile));
  }

  async list(query: DeveloperProfileListQuery): Promise<DeveloperProfile[]> {
    return this.state.developerProfiles
      .filter((profile) => !profile.isDeleted && beforeCursor(profile, query.cursor))
      .sort(comparePage)
      .slice(0, query.limit)
      .map((profile) => structuredClone(profile));
  }

  async update(
    id: string,
    patch: DeveloperProfilePatch,
    updatedAt: Date,
  ): Promise<DeveloperProfile | null> {
    const profile = this.state.developerProfiles.find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    if (!profile) return null;
    Object.assign(profile, patch, { updatedAt });
    return structuredClone(profile);
  }
}
