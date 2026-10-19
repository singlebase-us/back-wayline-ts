import type { ActorContext } from "@wayline/common/identity";

const unsafeFilenameCharacters = /[^A-Za-z0-9._-]+/g;

export function createObjectPath(input: {
  businessCode: string;
  actor: ActorContext;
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

export function actorOwnsPath(actor: ActorContext, path: string): boolean {
  const parts = path.split("/");
  if (parts.length !== 4) return false;
  try {
    const expectedActorType: string = actor.type;
    return (
      decodeURIComponent(parts[1] ?? "") === expectedActorType &&
      decodeURIComponent(parts[2] ?? "") === actor.id
    );
  } catch {
    return false;
  }
}
