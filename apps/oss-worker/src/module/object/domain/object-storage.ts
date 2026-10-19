export type ActorType = "user" | "admin";

export interface Actor {
  id: string;
  type: ActorType;
}

export interface StoredObject {
  bucket: string;
  path: string;
  filename: string;
}

export interface SignedUpload {
  url: string;
  token: string;
}

export interface SignedDownload {
  url: string;
}

export interface ObjectMetadata {
  path: string;
  size: number | null;
  contentType: string | null;
  etag: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ObjectStorage {
  createSignedUpload(path: string): Promise<SignedUpload>;
  createSignedDownload(path: string, expiresInSeconds: number): Promise<SignedDownload>;
  metadata(path: string): Promise<ObjectMetadata>;
  delete(path: string): Promise<void>;
}
