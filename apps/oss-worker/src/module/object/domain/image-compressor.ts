export interface ImageContent {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface ImageCompressor {
  compress(image: ImageContent): Promise<ImageContent>;
}

export class InvalidImageError extends Error {
  constructor(options?: ErrorOptions) {
    super("invalid image", options);
    this.name = "InvalidImageError";
  }
}
