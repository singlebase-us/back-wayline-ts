import { ObjectNotFoundError } from "../domain/error";
import type {
  ObjectContent,
  ObjectMetadata,
  ObjectStorage,
  SignedDownload,
  SignedUpload,
} from "../domain/object-storage";

type Fetcher = typeof fetch;

export class SupabaseObjectStorage implements ObjectStorage {
  private readonly storageUrl: string;
  private readonly fetcher: Fetcher;

  constructor(
    projectUrl: string,
    private readonly secretKey: string,
    private readonly bucket: string,
    private readonly cacheMaxAgeSeconds = 3600,
    fetcher: Fetcher = fetch,
  ) {
    const url = new URL(projectUrl);
    if (url.protocol !== "https:" && !isLocalhost(url)) {
      throw new Error("OSS_SUPABASE_URL must use https outside localhost");
    }
    if (!Number.isSafeInteger(cacheMaxAgeSeconds) || cacheMaxAgeSeconds <= 0) {
      throw new Error("OSS_OBJECT_CACHE_MAX_AGE_SECONDS must be a positive integer");
    }
    this.storageUrl = `${url.toString().replace(/\/$/, "")}/storage/v1`;
    this.fetcher = (input, init) => fetcher(input, init);
  }

  async upload(path: string, content: ObjectContent): Promise<void> {
    const headers = this.authHeaders();
    headers.set("Content-Type", content.contentType || "application/octet-stream");
    headers.set("Cache-Control", `max-age=${this.cacheMaxAgeSeconds}`);
    headers.set("x-upsert", String(content.upsert ?? false));
    await this.fetchResponse("POST", `/object/${storagePath(this.bucket, path)}`, {
      headers,
      body: copiedArrayBuffer(content.bytes),
    });
  }

  async createSignedUpload(path: string): Promise<SignedUpload> {
    const data = await this.request<{ url?: unknown }>(
      "POST",
      `/object/upload/sign/${storagePath(this.bucket, path)}`,
      {},
    );
    const relativeUrl = stringValue(data.url);
    const url = this.absoluteUrl(relativeUrl);
    const token = new URL(url).searchParams.get("token");
    if (!token) throw new Error("Supabase signed upload response did not contain a token");
    return { url, token };
  }

  async createSignedDownload(path: string, expiresInSeconds: number): Promise<SignedDownload> {
    const data = await this.request<{ signedURL?: unknown }>(
      "POST",
      `/object/sign/${storagePath(this.bucket, path)}`,
      { expiresIn: expiresInSeconds },
    );
    return { url: this.absoluteUrl(stringValue(data.signedURL)) };
  }

  async metadata(path: string): Promise<ObjectMetadata> {
    const data = await this.request<Record<string, unknown>>(
      "GET",
      `/object/info/${storagePath(this.bucket, path)}`,
    );
    const metadata = recordValue(data.metadata);
    return {
      path,
      size: numberOrNull(metadata.size),
      contentType: stringOrNull(metadata.mimetype) ?? stringOrNull(metadata.contentType),
      etag: stringOrNull(metadata.eTag) ?? stringOrNull(metadata.etag),
      createdAt: stringOrNull(data.created_at),
      updatedAt: stringOrNull(data.updated_at),
    };
  }

  async delete(path: string): Promise<void> {
    await this.request("DELETE", `/object/${encodeURIComponent(this.bucket)}`, {
      prefixes: [path],
    });
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers = this.authHeaders();
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers.set("Content-Type", "application/json");
      init.body = JSON.stringify(body);
    }
    const response = await this.fetchResponse(method, path, init);
    return await response.json<T>();
  }

  private async fetchResponse(method: string, path: string, init: RequestInit): Promise<Response> {
    const response = await this.fetcher(`${this.storageUrl}${path}`, { ...init, method });
    if (response.status === 404) {
      throw new ObjectNotFoundError({ cause: await response.text() });
    }
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 512);
      throw new Error(`Supabase Storage request failed with ${response.status}: ${detail}`);
    }
    return response;
  }

  private authHeaders(): Headers {
    const headers = new Headers({ apikey: this.secretKey });
    if (looksLikeJwt(this.secretKey)) headers.set("Authorization", `Bearer ${this.secretKey}`);
    return headers;
  }

  private absoluteUrl(path: string): string {
    if (/^https?:\/\//.test(path)) return path;
    return `${this.storageUrl}${path.startsWith("/") ? path : `/${path}`}`;
  }
}

function storagePath(bucket: string, path: string): string {
  return [bucket, ...path.split("/")].map(encodeURIComponent).join("/");
}

function stringValue(value: unknown): string {
  if (typeof value !== "string" || !value) throw new Error("invalid Supabase Storage response");
  return value;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function recordValue(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function looksLikeJwt(value: string): boolean {
  return value.split(".").length === 3;
}

function isLocalhost(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
}

function copiedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}
