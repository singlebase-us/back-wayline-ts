import { sql } from "drizzle-orm";
import { boolean, index, pgSchema, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { isAvatarUri } from "./avatar";
import { developerProfileErrors } from "./error";

const hubSchema = pgSchema("hub");

export const developerProfileLimits = {
  name: 128,
  avatarUrl: 2048,
  description: 4000,
} as const;

export const developerProfiles = hubSchema.table(
  "developer_profiles",
  {
    id: uuid("id").primaryKey(),
    name: varchar("name", { length: developerProfileLimits.name }).notNull(),
    avatarUrl: varchar("avatar_url", { length: developerProfileLimits.avatarUrl }),
    bio: text("bio").notNull().default(""),
    technologyStack: text("technology_stack").notNull().default(""),
    strengths: text("strengths").notNull().default(""),
    isDeleted: boolean("is_deleted").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("developer_profiles_page_idx")
      .on(table.createdAt.desc(), table.id.desc())
      .where(sql`${table.isDeleted} = FALSE`),
  ],
);

export type DeveloperProfile = typeof developerProfiles.$inferSelect;

export interface DeveloperProfileInput {
  name?: string | undefined;
  avatarUrl?: string | null | undefined;
  bio?: string | undefined;
  technologyStack?: string | undefined;
  strengths?: string | undefined;
}

export type DeveloperProfilePatch = Partial<
  Pick<DeveloperProfile, "name" | "avatarUrl" | "bio" | "technologyStack" | "strengths">
>;

export interface DeveloperProfileUpdatePlan {
  patch: DeveloperProfilePatch;
  changes: Record<string, unknown>;
}

const profileFields = ["name", "avatarUrl", "bio", "technologyStack", "strengths"] as const;

export function buildDeveloperProfile(
  id: string,
  input: DeveloperProfileInput,
  now: Date,
): DeveloperProfile {
  const normalized = normalizeProfile(input, true);
  if (!normalized.name) throw developerProfileErrors.invalidInput;
  return {
    id,
    name: normalized.name,
    avatarUrl: normalized.avatarUrl ?? null,
    bio: normalized.bio ?? "",
    technologyStack: normalized.technologyStack ?? "",
    strengths: normalized.strengths ?? "",
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function normalizeDeveloperProfileUpdate(
  input: DeveloperProfileInput,
): DeveloperProfilePatch {
  if (Object.keys(input).length === 0) throw developerProfileErrors.invalidInput;
  return normalizeProfile(input, false);
}

export function planDeveloperProfileUpdate(
  current: DeveloperProfile,
  normalized: DeveloperProfilePatch,
): DeveloperProfileUpdatePlan {
  const patch: DeveloperProfilePatch = {};
  const changes: Record<string, unknown> = {};
  for (const field of profileFields) {
    const next = normalized[field];
    if (next !== undefined && next !== current[field]) {
      Object.assign(patch, { [field]: next });
      changes[toSnakeCase(field)] = { from: current[field], to: next };
    }
  }
  return { patch, changes };
}

function normalizeProfile(
  input: DeveloperProfileInput,
  applyDefaults: boolean,
): DeveloperProfilePatch {
  const normalized: DeveloperProfilePatch = {};

  if (input.name !== undefined || applyDefaults) {
    const name = input.name?.trim();
    if (!name || name.length > developerProfileLimits.name) {
      throw developerProfileErrors.invalidInput;
    }
    normalized.name = name;
  }

  if (input.avatarUrl !== undefined) {
    normalized.avatarUrl = normalizeAvatarUrl(input.avatarUrl);
  } else if (applyDefaults) {
    normalized.avatarUrl = null;
  }

  assignDescription(normalized, "bio", input.bio, applyDefaults);
  assignDescription(normalized, "technologyStack", input.technologyStack, applyDefaults);
  assignDescription(normalized, "strengths", input.strengths, applyDefaults);

  return normalized;
}

function normalizeAvatarUrl(value: string | null): string | null {
  if (value === null) return null;
  const candidate = value.trim();
  if (!candidate || candidate.length > developerProfileLimits.avatarUrl) {
    throw developerProfileErrors.invalidInput;
  }
  if (isAvatarUri(candidate)) return candidate;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw developerProfileErrors.invalidInput;
    }
    return url.toString();
  } catch {
    throw developerProfileErrors.invalidInput;
  }
}

function assignDescription(
  target: DeveloperProfilePatch,
  field: "bio" | "technologyStack" | "strengths",
  value: string | undefined,
  applyDefault: boolean,
): void {
  if (value !== undefined) {
    const normalized = value.trim();
    if (normalized.length > developerProfileLimits.description) {
      throw developerProfileErrors.invalidInput;
    }
    target[field] = normalized;
  } else if (applyDefault) {
    target[field] = "";
  }
}

function toSnakeCase(value: (typeof profileFields)[number]): string {
  return value.replace(/[A-Z]/gu, (character) => `_${character.toLowerCase()}`);
}
