import { describe, expect, it } from "vitest";
import { contentMd5, isSupportedImage } from "./image";

describe("image utilities", () => {
  it("computes a stable lowercase MD5", () => {
    expect(contentMd5(new TextEncoder().encode("hello"))).toBe("5d41402abc4b2a76b9719d911017c592");
  });

  it("requires the declared image MIME to match its magic bytes", () => {
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    expect(isSupportedImage("image/png", png)).toBe(true);
    expect(isSupportedImage("image/jpeg", png)).toBe(false);
  });
});
