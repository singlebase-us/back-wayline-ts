import { OssClientError, type OssClient } from "@wayline/common/oss-client";
import type {
  AvatarStorage,
  AvatarUpload,
  CreateAvatarUploadInput,
} from "../domain/avatar-storage";
import { AvatarObjectNotFoundError } from "../domain/error";

export class OssAvatarStorage implements AvatarStorage {
  constructor(private readonly client: OssClient) {}

  async createUpload(input: CreateAvatarUploadInput): Promise<AvatarUpload> {
    const upload = await this.client.createUpload(input);
    return {
      uri: upload.object.path,
      uploadUrl: upload.uploadUrl,
      token: upload.token,
      method: upload.method,
    };
  }

  async verifyObject(uri: string): Promise<void> {
    try {
      await this.client.metadata(uri);
    } catch (error) {
      if (error instanceof OssClientError && error.status === 404) {
        throw new AvatarObjectNotFoundError({ cause: error });
      }
      throw error;
    }
  }
}
