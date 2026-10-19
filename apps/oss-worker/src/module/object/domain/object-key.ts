const unsafeFilenameCharacters = /[^A-Za-z0-9._-]+/g;

export function createObjectPath(input: {
  businessCode: string;
  filename: string;
  objectId: string;
}): string {
  return [input.businessCode, `${input.objectId}-${input.filename}`]
    .map(encodeURIComponent)
    .join("/");
}

export function safeFilename(input: string): string {
  const leaf = input.trim().replaceAll("\\", "/").split("/").at(-1) ?? "";
  const normalized = leaf
    .replace(unsafeFilenameCharacters, "_")
    .replace(/^[_\s.]+|[_\s.]+$/g, "")
    .slice(0, 180);
  return normalized === "." || normalized === ".." ? "" : normalized;
}
