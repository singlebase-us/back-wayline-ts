export interface UploadAvatarInput {
  businessCode: string;
  objectName: string;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface AvatarUpload {
  uri: string;
}

export interface AvatarStorage {
  upload(input: UploadAvatarInput): Promise<AvatarUpload>;
  verifyObject(uri: string): Promise<void>;
}
