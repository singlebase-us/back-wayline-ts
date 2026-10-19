import type {
  CreateDownloadRequest,
  CreateUploadRequest,
  DownloadResponse,
  ObjectMetadataResponse,
  UploadResponse,
} from "../app/dto";
import { ObjectNotFoundError, ossErrors } from "../domain/error";
import { createObjectPath, safeFilename, safeObjectName } from "../domain/object-key";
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

  async createUpload(request: CreateUploadRequest): Promise<UploadResponse> {
    const filename = safeFilename(request.filename);
    if (!filename) throw ossErrors.invalidInput;
    const objectName = safeObjectName(request.objectName ?? `${this.id()}-${filename}`);
    if (!objectName) throw ossErrors.invalidInput;
    const object = {
      bucket: this.bucket,
      filename,
      path: createObjectPath({
        businessCode: request.businessCode,
        objectName,
      }),
    };
    try {
      const upload = await this.storage.createSignedUpload(object.path);
      return { object, upload_url: upload.url, token: upload.token, method: "PUT" };
    } catch (error) {
      throw ossErrors.storageUnavailable(error);
    }
  }

  async createDownload(request: CreateDownloadRequest): Promise<DownloadResponse> {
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

  async metadata(path: string): Promise<ObjectMetadataResponse> {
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

  async delete(path: string): Promise<void> {
    try {
      await this.storage.delete(path);
    } catch (error) {
      this.rethrowStorageError(error);
    }
  }

  private rethrowStorageError(error: unknown): never {
    if (error instanceof ObjectNotFoundError) throw ossErrors.notFound;
    throw ossErrors.storageUnavailable(error);
  }
}
