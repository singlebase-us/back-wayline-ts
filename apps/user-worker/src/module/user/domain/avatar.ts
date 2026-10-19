export function avatarBusinessCode(userId: string): string {
  return `avatar-${userId}`;
}

export function isAvatarUriForUser(uri: string, userId: string): boolean {
  return uri.startsWith(`${encodeURIComponent(avatarBusinessCode(userId))}/`);
}

export function isSupportedAvatarImage(contentType: string, bytes: Uint8Array): boolean {
  if (contentType === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (contentType === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return signature.every((byte, index) => bytes[index] === byte);
  }
  if (contentType === "image/webp") {
    return ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP");
  }
  return false;
}

function ascii(bytes: Uint8Array, offset: number, expected: string): boolean {
  return [...expected].every(
    (character, index) => bytes[offset + index] === character.charCodeAt(0),
  );
}
