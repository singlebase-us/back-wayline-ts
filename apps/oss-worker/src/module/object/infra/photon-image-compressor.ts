import { PhotonImage, SamplingFilter, resize } from "@cf-wasm/photon";
import {
  InvalidImageError,
  type ImageCompressor,
  type ImageContent,
} from "../domain/image-compressor";

const defaultMaxDimension = 512;
const defaultJpegQuality = 82;

export class PhotonImageCompressor implements ImageCompressor {
  constructor(
    private readonly maxDimension = defaultMaxDimension,
    private readonly jpegQuality = defaultJpegQuality,
  ) {
    if (!Number.isSafeInteger(maxDimension) || maxDimension <= 0) {
      throw new Error("maxDimension must be a positive integer");
    }
    if (!Number.isSafeInteger(jpegQuality) || jpegQuality < 1 || jpegQuality > 100) {
      throw new Error("jpegQuality must be an integer between 1 and 100");
    }
  }

  async compress(image: ImageContent): Promise<ImageContent> {
    let source: PhotonImage | undefined;
    let resized: PhotonImage | undefined;
    let flattened: PhotonImage | undefined;
    try {
      source = PhotonImage.new_from_byteslice(image.bytes);
      const sourceWidth = source.get_width();
      const sourceHeight = source.get_height();
      if (sourceWidth <= 0 || sourceHeight <= 0) throw new InvalidImageError();

      const dimensions = constrainedDimensions(sourceWidth, sourceHeight, this.maxDimension);
      const workingImage =
        dimensions.width === sourceWidth && dimensions.height === sourceHeight
          ? source
          : (resized = resize(source, dimensions.width, dimensions.height, SamplingFilter.Nearest));
      const pixels = workingImage.get_raw_pixels();
      flattenTransparencyOnWhite(pixels);
      flattened = new PhotonImage(pixels, dimensions.width, dimensions.height);

      return {
        filename: previewFilename(image.filename),
        contentType: "image/jpeg",
        bytes: flattened.get_bytes_jpeg(this.jpegQuality),
      };
    } catch (error) {
      if (error instanceof InvalidImageError) throw error;
      throw new InvalidImageError({ cause: error });
    } finally {
      flattened?.free();
      resized?.free();
      source?.free();
    }
  }
}

function constrainedDimensions(width: number, height: number, maxDimension: number) {
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function flattenTransparencyOnWhite(pixels: Uint8Array): void {
  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = pixels[index + 3] ?? 255;
    for (let channel = 0; channel < 3; channel += 1) {
      const value = pixels[index + channel] ?? 0;
      pixels[index + channel] = Math.round((value * alpha + 255 * (255 - alpha)) / 255);
    }
    pixels[index + 3] = 255;
  }
}

function previewFilename(filename: string): string {
  const extensionIndex = filename.lastIndexOf(".");
  const base = extensionIndex > 0 ? filename.slice(0, extensionIndex) : filename;
  return `${base || "image"}_preview.jpg`;
}
