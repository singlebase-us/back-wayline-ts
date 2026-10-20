import { type ActorContext, ActorType } from "@wayline/common/identity";
import { paginateByCursor } from "@wayline/common/pagination";
import type { AuditEvent } from "../../audit/domain/audit-event";
import type { DeveloperProfileTransaction } from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import type {
  BatchGetDeveloperProfilesRequest,
  CreateDeveloperProfileRequest,
  DeveloperProfilePage,
  ListDeveloperProfilesRequest,
  ListAdminDeveloperProfilesRequest,
  SetDeveloperAvatarRequest,
  UpdateDeveloperProfileRequest,
} from "../app/dto";
import { maxAvatarUploadBytes, maxBatchDeveloperProfileIds } from "../app/dto";
import {
  avatarBusinessCode,
  avatarObjectName,
  isAvatarUri,
  isSupportedAvatarImage,
} from "../domain/avatar";
import type { AvatarStorage, AvatarUpload } from "../domain/avatar-storage";
import {
  buildDeveloperProfile,
  normalizeDeveloperProfileUpdate,
  planDeveloperProfileUpdate,
  type DeveloperProfile,
} from "../domain/developer-profile";
import {
  AvatarObjectNotFoundError,
  AvatarStorageNotConfiguredError,
  InvalidAvatarImageError,
  UnexpectedAvatarUriError,
  developerProfileErrors,
} from "../domain/error";

export class DeveloperProfileService {
  constructor(
    private readonly transaction: DeveloperProfileTransaction,
    private readonly avatarStorage: AvatarStorage | null = null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async uploadAvatar(
    actor: ActorContext | null,
    request: { filename: string; contentType: string; bytes: Uint8Array },
  ): Promise<AvatarUpload> {
    requireActor(actor, ActorType.AdminUser);
    if (
      !request.filename.trim() ||
      request.filename.length > 255 ||
      request.bytes.byteLength === 0 ||
      request.bytes.byteLength > maxAvatarUploadBytes ||
      !isSupportedAvatarImage(request.contentType, request.bytes)
    ) {
      throw developerProfileErrors.invalidInput;
    }
    try {
      const upload = await this.requireAvatarStorage().upload({
        businessCode: avatarBusinessCode,
        objectName: avatarObjectName(request.bytes),
        filename: request.filename,
        contentType: request.contentType,
        bytes: request.bytes,
      });
      if (!isAvatarUri(upload.uri)) throw new UnexpectedAvatarUriError();
      return upload;
    } catch (error) {
      if (error instanceof InvalidAvatarImageError) throw developerProfileErrors.invalidInput;
      throw developerProfileErrors.avatarStorageUnavailable(error);
    }
  }

  async setAvatar(
    actor: ActorContext | null,
    id: string,
    request: SetDeveloperAvatarRequest,
    requestId: string,
  ): Promise<DeveloperProfile> {
    const admin = requireActor(actor, ActorType.AdminUser);
    if (!isUuid(id) || !isAvatarUri(request.avatarUri)) {
      throw developerProfileErrors.invalidInput;
    }
    await this.get(admin, id);
    try {
      await this.requireAvatarStorage().verifyObject(request.avatarUri);
    } catch (error) {
      if (error instanceof AvatarObjectNotFoundError) throw developerProfileErrors.avatarNotFound;
      throw developerProfileErrors.avatarStorageUnavailable(error);
    }
    return await this.update(admin, id, { avatarUrl: request.avatarUri }, requestId);
  }

  async create(
    actor: ActorContext | null,
    request: CreateDeveloperProfileRequest,
    requestId: string,
  ): Promise<DeveloperProfile> {
    const admin = requireActor(actor, ActorType.AdminUser);
    const now = this.now();
    const profile = buildDeveloperProfile(crypto.randomUUID(), request, now);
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
    request: ListDeveloperProfilesRequest | ListAdminDeveloperProfilesRequest,
  ): Promise<DeveloperProfilePage> {
    requireAuthenticatedActor(actor);
    const search = "query" in request ? request.query?.trim().toLowerCase() : undefined;
    return await paginateByCursor({
      request,
      invalidInput: developerProfileErrors.invalidInput,
      load: (query) =>
        this.transaction.run(({ developerProfiles }) =>
          developerProfiles.list({
            ...query,
            ...(search ? { query: search } : {}),
          }),
        ),
      cursorOf: ({ createdAt, id }) => ({ createdAt, id }),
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

  async batchGet(
    actor: ActorContext | null,
    request: BatchGetDeveloperProfilesRequest,
  ): Promise<DeveloperProfile[]> {
    requireAuthenticatedActor(actor);
    if (
      request.ids.length < 1 ||
      request.ids.length > maxBatchDeveloperProfileIds ||
      request.ids.some((id) => !isUuid(id))
    ) {
      throw developerProfileErrors.invalidInput;
    }
    const ids = [...new Set(request.ids)];
    const profiles = await this.transaction.run(({ developerProfiles }) =>
      developerProfiles.findByIds(ids),
    );
    const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
    return ids.flatMap((id) => {
      const profile = profileById.get(id);
      return profile ? [profile] : [];
    });
  }

  async update(
    actor: ActorContext | null,
    id: string,
    request: UpdateDeveloperProfileRequest,
    requestId: string,
  ): Promise<DeveloperProfile> {
    const admin = requireActor(actor, ActorType.AdminUser);
    if (!isUuid(id)) throw developerProfileErrors.invalidInput;
    const normalized = normalizeDeveloperProfileUpdate(request);
    return await this.transaction.run(async ({ developerProfiles, audits }) => {
      const current = await developerProfiles.findById(id);
      if (!current) throw developerProfileErrors.notFound;
      const { patch, changes } = planDeveloperProfileUpdate(current, normalized);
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

  async softDelete(
    actor: ActorContext | null,
    id: string,
    requestId: string,
  ): Promise<{ id: string }> {
    const admin = requireActor(actor, ActorType.AdminUser);
    if (!isUuid(id)) throw developerProfileErrors.invalidInput;
    return await this.transaction.run(async ({ developerProfiles, audits }) => {
      const now = this.now();
      const result = await developerProfiles.softDelete(id, now);
      if (!result) throw developerProfileErrors.notFound;
      if (result.changed) {
        await audits.append(
          auditEvent(
            admin,
            "developer_profile.deleted",
            id,
            requestId,
            { is_deleted: { from: false, to: true } },
            now,
          ),
        );
      }
      return { id: result.profile.id };
    });
  }

  private requireAvatarStorage(): AvatarStorage {
    if (!this.avatarStorage) {
      throw developerProfileErrors.avatarStorageUnavailable(new AvatarStorageNotConfiguredError());
    }
    return this.avatarStorage;
  }
}

function requireAuthenticatedActor(actor: ActorContext | null): ActorContext {
  if (!actor || !isUuid(actor.id)) throw developerProfileErrors.authenticationRequired;
  return actor;
}

function requireActor(actor: ActorContext | null, type: ActorType): ActorContext {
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
