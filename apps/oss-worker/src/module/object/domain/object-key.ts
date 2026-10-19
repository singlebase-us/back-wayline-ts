import type { Actor } from "./object-storage";

const unsafeFilenameCharacters = /[^A-Za-z0-9._-]+/g;

export function createObjectPath(input: {
  businessCode: string;
  actor: Actor;
  filename: string;
  objectId: string;
}): string {
  return [
    input.businessCode,
    input.actor.type,
    input.actor.id,
    `${input.objectId}-${input.filename}`,
  ]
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

export function actorOwnsPath(actor: Actor, path: string): boolean {
  const parts = path.split("/");
  if (parts.length !== 4) return false;
  try {
    return (
      decodeURIComponent(parts[1] ?? "") === actor.type &&
      decodeURIComponent(parts[2] ?? "") === actor.id
    );
  } catch {
    return false;
  }
}
