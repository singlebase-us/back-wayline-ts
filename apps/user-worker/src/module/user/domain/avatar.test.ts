import { describe, expect, it } from "vitest";
import {
  avatarBusinessCode,
  avatarObjectName,
  isAvatarUri,
  isSupportedAvatarImage,
} from "./avatar";

describe("avatar storage rules", () => {
  it("uses one avatar directory and the source content MD5 as the JPEG filename", () => {
    const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    expect(avatarBusinessCode).toBe("avatar");
    expect(avatarObjectName(bytes)).toBe("e9dd2797018cad79186e03e8c5aec8dc.jpg");
    expect(isAvatarUri("avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg")).toBe(true);
    expect(isAvatarUri("avatar-user/e9dd2797018cad79186e03e8c5aec8dc.jpg")).toBe(false);
    expect(isAvatarUri("avatar/not-an-md5.jpg")).toBe(false);
  });

  it("accepts JPEG, PNG and WebP only when MIME and magic bytes agree", () => {
    expect(isSupportedAvatarImage("image/jpeg", Uint8Array.of(0xff, 0xd8, 0xff))).toBe(true);
    expect(
      isSupportedAvatarImage(
        "image/png",
        Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
      ),
    ).toBe(true);
    expect(isSupportedAvatarImage("image/webp", new TextEncoder().encode("RIFF0000WEBP"))).toBe(
      true,
    );
    expect(isSupportedAvatarImage("image/png", Uint8Array.of(0xff, 0xd8, 0xff))).toBe(false);
  });
});
