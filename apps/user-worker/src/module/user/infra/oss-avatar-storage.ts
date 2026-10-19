import { OssClientError, type OssClient } from "@wayline/common/oss-client";
import type { AvatarStorage, AvatarUpload, UploadAvatarInput } from "../domain/avatar-storage";
import { AvatarObjectNotFoundError, InvalidAvatarImageError } from "../domain/error";

export class OssAvatarStorage implements AvatarStorage {
  constructor(private readonly client: OssClient) {}

  async upload(input: UploadAvatarInput): Promise<AvatarUpload> {
    try {
      const object = await this.client.uploadObject({
        ...input,
        compressImage: true,
        upsert: true,
      });
      return { uri: object.path };
    } catch (error) {
      if (error instanceof OssClientError && error.status === 400) {
        throw new InvalidAvatarImageError({ cause: error });
      }
      throw error;
    }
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
