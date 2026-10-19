import { internalHeaders } from "@wayline/contracts";

export interface OssTransport {
  fetch(request: Request): Promise<Response>;
}

export interface CreateOssUploadInput {
  businessCode: string;
  filename: string;
  objectName?: string;
}

export interface OssUpload {
  object: {
    bucket: string;
    path: string;
    filename: string;
  };
  uploadUrl: string;
  token: string;
  method: "PUT";
}

export interface OssObjectMetadata {
  path: string;
  size: number | null;
  contentType: string | null;
  etag: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export class OssClientError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: number | null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "OssClientError";
  }
}

export class OssClient {
  private readonly baseUrl: URL;

  constructor(
    private readonly transport: OssTransport,
    private readonly internalApiKey: string,
    baseUrl = "https://oss.internal/",
  ) {
    if (!internalApiKey.trim()) throw new Error("OSS internal API key is required");
    this.baseUrl = new URL(ensureTrailingSlash(baseUrl));
  }

  async createUpload(input: CreateOssUploadInput): Promise<OssUpload> {
    const body: {
      business_code: string;
      filename: string;
      object_name?: string;
    } = {
      business_code: input.businessCode,
      filename: input.filename,
    };
    if (input.objectName !== undefined) body.object_name = input.objectName;

    const data = await this.request("api/v1/objects/upload-url", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [internalHeaders.apiKey]: this.internalApiKey,
      },
      body: JSON.stringify(body),
    });
    return parseUpload(data);
  }

  async metadata(path: string): Promise<OssObjectMetadata> {
    const url = new URL("api/v1/objects/metadata", this.baseUrl);
    url.searchParams.set("path", path);
    return parseMetadata(await this.request(url));
  }

  private async request(path: string | URL, init?: RequestInit): Promise<unknown> {
    const url = typeof path === "string" ? new URL(path, this.baseUrl) : path;
    let response: Response;
    try {
      response = await this.transport.fetch(new Request(url, init));
    } catch (error) {
      throw new OssClientError("OSS request failed", null, null, { cause: error });
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      throw new OssClientError("OSS returned invalid JSON", response.status, null, {
        cause: error,
      });
    }

    const envelope = asRecord(payload);
    if (!envelope) {
      throw new OssClientError("OSS returned an invalid response", response.status, null);
    }
    const code = typeof envelope.code === "number" ? envelope.code : null;
    if (!response.ok || code !== 0 || !("data" in envelope)) {
      throw new OssClientError("OSS request was rejected", response.status, code);
    }
    return envelope.data;
  }
}

function parseUpload(value: unknown): OssUpload {
  const data = requiredRecord(value, "upload");
  const object = requiredRecord(data.object, "upload object");
  return {
    object: {
      bucket: requiredString(object.bucket, "bucket"),
      path: requiredString(object.path, "path"),
      filename: requiredString(object.filename, "filename"),
    },
    uploadUrl: requiredString(data.upload_url, "upload URL"),
    token: requiredString(data.token, "upload token"),
    method: requiredLiteral(data.method, "PUT", "upload method"),
  };
}

function parseMetadata(value: unknown): OssObjectMetadata {
  const data = requiredRecord(value, "metadata");
  return {
    path: requiredString(data.path, "path"),
    size: nullableNumber(data.size, "size"),
    contentType: nullableString(data.content_type, "content type"),
    etag: nullableString(data.etag, "etag"),
    createdAt: nullableString(data.created_at, "created at"),
    updatedAt: nullableString(data.updated_at, "updated at"),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requiredRecord(value: unknown, name: string): Record<string, unknown> {
  const record = asRecord(value);
  if (!record) throw invalidResponse(name);
  return record;
}

function requiredString(value: unknown, name: string): string {
  if (typeof value !== "string" || !value) throw invalidResponse(name);
  return value;
}

function nullableString(value: unknown, name: string): string | null {
  if (value === null) return null;
  return requiredString(value, name);
}

function nullableNumber(value: unknown, name: string): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) throw invalidResponse(name);
  return value;
}

function requiredLiteral<const Value extends string>(
  value: unknown,
  expected: Value,
  name: string,
): Value {
  if (value !== expected) throw invalidResponse(name);
  return expected;
}

function invalidResponse(field: string): OssClientError {
  return new OssClientError(`OSS response has an invalid ${field}`, 502, null);
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith("/") ? value : `${value}/`;
}
