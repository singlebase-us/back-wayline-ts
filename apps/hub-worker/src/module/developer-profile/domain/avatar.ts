import { contentMd5, isSupportedImage } from "@wayline/common/image";

export const avatarBusinessCode = "avatar";

export function avatarObjectName(bytes: Uint8Array): string {
  return `${contentMd5(bytes)}.jpg`;
}

export function isAvatarUri(uri: string): boolean {
  return /^avatar\/[0-9a-f]{32}\.jpg$/u.test(uri);
}

export function isSupportedAvatarImage(contentType: string, bytes: Uint8Array): boolean {
  return isSupportedImage(contentType, bytes);
}
