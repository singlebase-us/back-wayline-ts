import type { ActorContext } from "@wayline/common/identity";
import type {
  CreateDownloadRequest,
  CreateUploadRequest,
  DownloadResponse,
  ObjectMetadataResponse,
  UploadResponse,
} from "../app/dto";
import { ObjectNotFoundError, ossErrors } from "../domain/error";
import { actorOwnsPath, createObjectPath, safeFilename } from "../domain/object-key";
import type { ObjectStorage } from "../domain/object-storage";

export class ObjectService {
  constructor(
    private readonly storage: ObjectStorage,
    private readonly bucket: string,
    private readonly defaultSignedUrlTtlSeconds: number,
    private readonly maxSignedUrlTtlSeconds: number,
    private readonly id: () => string = () => crypto.randomUUID(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async createUpload(actor: ActorContext, request: CreateUploadRequest): Promise<UploadResponse> {
    const filename = safeFilename(request.filename);
    if (!filename) throw ossErrors.invalidInput;
    const object = {
      bucket: this.bucket,
      filename,
      path: createObjectPath({
        businessCode: request.businessCode,
        actor,
        filename,
        objectId: this.id(),
      }),
    };
    try {
      const upload = await this.storage.createSignedUpload(object.path);
      return { object, upload_url: upload.url, token: upload.token, method: "PUT" };
    } catch (error) {
      throw ossErrors.storageUnavailable(error);
    }
  }

  async createDownload(
    actor: ActorContext,
    request: CreateDownloadRequest,
  ): Promise<DownloadResponse> {
    this.assertOwner(actor, request.path);
    const expiresIn = Math.min(
      request.expiresIn ?? this.defaultSignedUrlTtlSeconds,
      this.maxSignedUrlTtlSeconds,
    );
    try {
      const download = await this.storage.createSignedDownload(request.path, expiresIn);
      return {
        path: request.path,
        signed_url: download.url,
        expires_at: new Date(this.now().getTime() + expiresIn * 1000).toISOString(),
      };
    } catch (error) {
      this.rethrowStorageError(error);
    }
  }

  async metadata(actor: ActorContext, path: string): Promise<ObjectMetadataResponse> {
    this.assertOwner(actor, path);
    try {
      const metadata = await this.storage.metadata(path);
      return {
        path: metadata.path,
        size: metadata.size,
        content_type: metadata.contentType,
        etag: metadata.etag,
        created_at: metadata.createdAt,
        updated_at: metadata.updatedAt,
      };
    } catch (error) {
      this.rethrowStorageError(error);
    }
  }

  async delete(actor: ActorContext, path: string): Promise<void> {
    this.assertOwner(actor, path);
    try {
      await this.storage.delete(path);
    } catch (error) {
      this.rethrowStorageError(error);
    }
  }

  private assertOwner(actor: ActorContext, path: string): void {
    if (!actorOwnsPath(actor, path)) throw ossErrors.forbidden;
  }

  private rethrowStorageError(error: unknown): never {
    if (error instanceof ObjectNotFoundError) throw ossErrors.notFound;
    throw ossErrors.storageUnavailable(error);
  }
}
