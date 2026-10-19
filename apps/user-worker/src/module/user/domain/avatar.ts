import { md5 } from "@noble/hashes/legacy.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

export function avatarBusinessCode(userId: string): string {
  return `avatar-${userId}`;
}

export function avatarObjectName(username: string, originalFilename: string): string {
  const safeUsername = [...username.trim().normalize("NFC")]
    .map((character) => (isPathCharacter(character) ? "_" : character))
    .join("");
  const filename = originalFilename.trim().normalize("NFC");
  return `${safeUsername}-${bytesToHex(md5(utf8ToBytes(filename)))}`;
}

export function avatarUri(userId: string, objectName: string): string {
  return [avatarBusinessCode(userId), objectName].map(encodeURIComponent).join("/");
}

export function isAvatarUriForUser(uri: string, userId: string): boolean {
  return uri.startsWith(`${encodeURIComponent(avatarBusinessCode(userId))}/`);
}

function isPathCharacter(character: string): boolean {
  const codePoint = character.codePointAt(0) ?? 0;
  return character === "/" || character === "\\" || codePoint <= 31 || codePoint === 127;
}
