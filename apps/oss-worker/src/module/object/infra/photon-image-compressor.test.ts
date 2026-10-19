import { PhotonImage } from "@cf-wasm/photon";
import { describe, expect, it } from "vitest";
import { PhotonImageCompressor } from "./photon-image-compressor";

describe("PhotonImageCompressor", () => {
  it("constrains the longest edge and converts transparency to a white JPEG background", async () => {
    const source = new PhotonImage(
      Uint8Array.from({ length: 4 * 2 * 4 }, (_, index) => (index % 4 === 3 ? 0 : 0)),
      4,
      2,
    );
    const sourceBytes = source.get_bytes();
    source.free();

    const result = await new PhotonImageCompressor(2, 82).compress({
      filename: "profile.png",
      contentType: "image/png",
      bytes: sourceBytes,
    });
    const output = PhotonImage.new_from_byteslice(result.bytes);
    const pixels = output.get_raw_pixels();

    expect(result.filename).toBe("profile_preview.jpg");
    expect(result.contentType).toBe("image/jpeg");
    expect([output.get_width(), output.get_height()]).toEqual([2, 1]);
    expect([...pixels.slice(0, 3)].every((value) => value > 240)).toBe(true);
    output.free();
  });

  it("rejects undecodable input", async () => {
    await expect(
      new PhotonImageCompressor().compress({
        filename: "broken.png",
        contentType: "image/png",
        bytes: Uint8Array.of(1, 2, 3),
      }),
    ).rejects.toMatchObject({ name: "InvalidImageError" });
  });
});
