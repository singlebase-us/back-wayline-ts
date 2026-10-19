import { describe, expect, it } from "vitest";
import { avatarBusinessCode, avatarObjectName, avatarUri, isAvatarUriForUser } from "./avatar";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";

describe("avatar object naming", () => {
  it("uses the username and MD5 of the original filename", () => {
    expect(avatarObjectName("Alice", "hello.txt")).toBe("Alice-2e54144ba487ae25d03a3caba233da71");
  });

  it("keeps usernames in one safe path segment", () => {
    const objectName = avatarObjectName("用/户\\名", "头像.png");
    expect(objectName).toMatch(/^用_户_名-[0-9a-f]{32}$/u);
    expect(avatarUri(userId, objectName)).toMatch(
      /^avatar-9f723f10-b43b-4a79-9a22-97c1de38cf27\/%E7%94%A8_/u,
    );
  });

  it("isolates avatar paths by Hub User ID", () => {
    const uri = `${avatarBusinessCode(userId)}/Alice-2e54144ba487ae25d03a3caba233da71`;
    expect(isAvatarUriForUser(uri, userId)).toBe(true);
    expect(isAvatarUriForUser(uri, "11111111-1111-4111-8111-111111111111")).toBe(false);
  });
});
