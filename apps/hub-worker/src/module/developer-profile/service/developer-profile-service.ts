import type { AuditEvent } from "../../audit/domain/audit-event";
import { decodeCursor, encodeCursor } from "../../shared/app/pagination";
import type { HubTransaction } from "../../shared/app/transaction";
import type { ActorContext } from "../../shared/domain/actor";
import { isUuid } from "../../shared/domain/validation";
import type {
  CreateDeveloperProfileRequest,
  DeveloperProfilePage,
  ListDeveloperProfilesRequest,
  UpdateDeveloperProfileRequest,
} from "../app/dto";
import type { DeveloperProfile } from "../domain/developer-profile";
import { developerProfileErrors } from "../domain/error";

export class DeveloperProfileService {
  constructor(
    private readonly transaction: HubTransaction,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(
    actor: ActorContext | null,
    request: CreateDeveloperProfileRequest,
    requestId: string,
  ): Promise<DeveloperProfile> {
    const admin = requireActor(actor, "admin");
    const now = this.now();
    const normalized = normalizeProfile(request, true);
    if (!normalized.name) throw developerProfileErrors.invalidInput;
    const profile: DeveloperProfile = {
      id: crypto.randomUUID(),
      name: normalized.name,
      avatarUrl: normalized.avatarUrl ?? null,
      bio: normalized.bio ?? "",
      technologyStack: normalized.technologyStack ?? "",
      strengths: normalized.strengths ?? "",
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };
    await this.transaction.run(async ({ developerProfiles, audits }) => {
      await developerProfiles.create(profile);
      await audits.append(
        auditEvent(
          admin,
          "developer_profile.created",
          profile.id,
          requestId,
          {
            name: { to: profile.name },
          },
          now,
        ),
      );
    });
    return profile;
  }

  async list(
    actor: ActorContext | null,
    request: ListDeveloperProfilesRequest,
  ): Promise<DeveloperProfilePage> {
    requireAuthenticatedActor(actor);
    if (!Number.isSafeInteger(request.limit) || request.limit < 1 || request.limit > 100) {
      throw developerProfileErrors.invalidInput;
    }
    const cursor = decodeCursor(request.cursor);
    if (cursor === null) throw developerProfileErrors.invalidInput;
    return await this.transaction.run(async ({ developerProfiles }) => {
      const items = await developerProfiles.list({
        limit: request.limit + 1,
        ...(cursor ? { cursor } : {}),
      });
      const hasNext = items.length > request.limit;
      const pageItems = hasNext ? items.slice(0, request.limit) : items;
      const last = pageItems.at(-1);
      return {
        items: pageItems,
        nextCursor:
          hasNext && last ? encodeCursor({ createdAt: last.createdAt, id: last.id }) : null,
      };
    });
  }

  async get(actor: ActorContext | null, id: string): Promise<DeveloperProfile> {
    requireAuthenticatedActor(actor);
    if (!isUuid(id)) throw developerProfileErrors.invalidInput;
    return await this.transaction.run(async ({ developerProfiles }) => {
      const profile = await developerProfiles.findById(id);
      if (!profile) throw developerProfileErrors.notFound;
      return profile;
    });
  }

  async update(
    actor: ActorContext | null,
    id: string,
    request: UpdateDeveloperProfileRequest,
    requestId: string,
  ): Promise<DeveloperProfile> {
    const admin = requireActor(actor, "admin");
    if (!isUuid(id) || Object.keys(request).length === 0) {
      throw developerProfileErrors.invalidInput;
    }
    const normalized = normalizeProfile(request, false);
    return await this.transaction.run(async ({ developerProfiles, audits }) => {
      const current = await developerProfiles.findById(id);
      if (!current) throw developerProfileErrors.notFound;
      const patch: UpdateDeveloperProfileRequest = {};
      const changes: Record<string, unknown> = {};
      for (const field of profileFields) {
        const next = normalized[field];
        if (next !== undefined && next !== current[field]) {
          Object.assign(patch, { [field]: next });
          changes[toSnakeCase(field)] = { from: current[field], to: next };
        }
      }
      if (Object.keys(patch).length === 0) return current;
      const now = this.now();
      const updated = await developerProfiles.update(id, patch, now);
      if (!updated) throw developerProfileErrors.notFound;
      await audits.append(
        auditEvent(admin, "developer_profile.updated", id, requestId, changes, now),
      );
      return updated;
    });
  }
}

const profileFields = ["name", "avatarUrl", "bio", "technologyStack", "strengths"] as const;

function normalizeProfile(
  request: CreateDeveloperProfileRequest | UpdateDeveloperProfileRequest,
  applyDefaults: boolean,
): UpdateDeveloperProfileRequest {
  const name = request.name?.trim();
  if ((applyDefaults || request.name !== undefined) && (!name || name.length > 128)) {
    throw developerProfileErrors.invalidInput;
  }
  const avatarUrl = normalizeAvatarUrl(request.avatarUrl);
  const bio = normalizeDescription(request.bio);
  const technologyStack = normalizeDescription(request.technologyStack);
  const strengths = normalizeDescription(request.strengths);
  return {
    ...(name !== undefined ? { name } : {}),
    ...(avatarUrl !== undefined ? { avatarUrl } : applyDefaults ? { avatarUrl: null } : {}),
    ...(bio !== undefined ? { bio } : applyDefaults ? { bio: "" } : {}),
    ...(technologyStack !== undefined
      ? { technologyStack }
      : applyDefaults
        ? { technologyStack: "" }
        : {}),
    ...(strengths !== undefined ? { strengths } : applyDefaults ? { strengths: "" } : {}),
  };
}

function normalizeAvatarUrl(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value;
  const candidate = value.trim();
  if (!candidate || candidate.length > 2048) throw developerProfileErrors.invalidInput;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw developerProfileErrors.invalidInput;
    }
    return url.toString();
  } catch {
    throw developerProfileErrors.invalidInput;
  }
}

function normalizeDescription(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const candidate = value.trim();
  if (candidate.length > 4000) throw developerProfileErrors.invalidInput;
  return candidate;
}

function requireAuthenticatedActor(actor: ActorContext | null): ActorContext {
  if (!actor || !isUuid(actor.id)) throw developerProfileErrors.authenticationRequired;
  return actor;
}

function requireActor(actor: ActorContext | null, type: ActorContext["type"]): ActorContext {
  const authenticated = requireAuthenticatedActor(actor);
  if (authenticated.type !== type) throw developerProfileErrors.adminRequired;
  return authenticated;
}

function auditEvent(
  actor: ActorContext,
  action: string,
  resourceId: string,
  requestId: string,
  changes: Record<string, unknown>,
  createdAt: Date,
): AuditEvent {
  return {
    id: crypto.randomUUID(),
    actorType: actor.type,
    actorId: actor.id,
    action,
    resourceType: "developer_profile",
    resourceId,
    organizationId: null,
    requestId,
    changes,
    createdAt,
  };
}

function toSnakeCase(value: (typeof profileFields)[number]): string {
  return value.replace(/[A-Z]/gu, (character) => `_${character.toLowerCase()}`);
}
