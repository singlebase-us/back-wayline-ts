export interface CreateAvatarUploadInput {
  businessCode: string;
  filename: string;
  objectName: string;
}

export interface AvatarUpload {
  uri: string;
  uploadUrl: string;
  token: string;
  method: "PUT";
}

export interface AvatarStorage {
  createUpload(input: CreateAvatarUploadInput): Promise<AvatarUpload>;
  verifyObject(uri: string): Promise<void>;
}
