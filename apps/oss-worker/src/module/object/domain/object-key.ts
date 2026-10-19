const unsafeFilenameCharacters = /[^A-Za-z0-9._-]+/g;

export function createObjectPath(input: { businessCode: string; objectName: string }): string {
  return [input.businessCode, input.objectName].map(encodeURIComponent).join("/");
}

export function safeFilename(input: string): string {
  const leaf = input.trim().replaceAll("\\", "/").split("/").at(-1) ?? "";
  const normalized = leaf
    .replace(unsafeFilenameCharacters, "_")
    .replace(/^[_\s.]+|[_\s.]+$/g, "")
    .slice(0, 180);
  return normalized === "." || normalized === ".." ? "" : normalized;
}

export function safeObjectName(input: string): string {
  const normalized = input.trim().normalize("NFC");
  if (
    !normalized ||
    normalized === "." ||
    normalized === ".." ||
    [...normalized].some(isUnsafeObjectNameCharacter)
  ) {
    return "";
  }
  return normalized;
}

function isUnsafeObjectNameCharacter(character: string): boolean {
  const codePoint = character.codePointAt(0) ?? 0;
  return character === "/" || character === "\\" || codePoint <= 31 || codePoint === 127;
}
