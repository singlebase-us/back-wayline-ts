import { describe, expect, it } from "vitest";
import { avatarBusinessCode, isAvatarUriForUser, isSupportedAvatarImage } from "./avatar";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";

describe("avatar storage rules", () => {
  it("isolates avatar paths by Hub User ID", () => {
    const uri = `${avatarBusinessCode(userId)}/Alice-2e54144ba487ae25d03a3caba233da71`;
    expect(isAvatarUriForUser(uri, userId)).toBe(true);
    expect(isAvatarUriForUser(uri, "11111111-1111-4111-8111-111111111111")).toBe(false);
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
