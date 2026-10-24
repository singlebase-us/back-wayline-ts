import { sql } from "drizzle-orm";
import { index, integer, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { organizationErrors } from "./error";
import {
  hubSchema,
  organizations,
  type OrganizationMembership,
  type OrganizationRole,
} from "./organization";

export const invitationStatuses = ["pending", "accepted", "expired", "revoked"] as const;
export const invitationDeliveryStatuses = ["queued", "sent", "failed"] as const;

/** 邀请只能产出协作者：组织 owner 唯一性由 membership 的部分唯一索引守护。 */
export const invitationRoles = ["collaborator"] as const;

export const invitationTtlSeconds = 7 * 24 * 60 * 60;
export const invitationQuotaWindowSeconds = 24 * 60 * 60;
export const invitationActorQuotaLimit = 20;
export const invitationOrganizationQuotaLimit = 50;
export const invitationResendCooldownSeconds = 60;
export const invitationEmailMaxLength = 320;

const tokenByteLength = 16;
const emailPattern = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/u;

export type InvitationStatus = (typeof invitationStatuses)[number];
export type InvitationDeliveryStatus = (typeof invitationDeliveryStatuses)[number];
export type InvitationRole = (typeof invitationRoles)[number];

export const organizationInvitations = hubSchema.table(
  "organization_invitations",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    role: varchar("role", { length: 32 }).$type<InvitationRole>().notNull(),
    email: varchar("email", { length: invitationEmailMaxLength }),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    status: varchar("status", { length: 32 }).$type<InvitationStatus>().notNull(),
    invitedBy: uuid("invited_by").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    deliveryStatus: varchar("delivery_status", { length: 32 })
      .$type<InvitationDeliveryStatus>()
      .notNull(),
    deliveryAttempts: integer("delivery_attempts").notNull().default(0),
    sentAt: timestamp("sent_at", { withTimezone: true, mode: "date" }),
    firstOpenedAt: timestamp("first_opened_at", { withTimezone: true, mode: "date" }),
    acceptedBy: uuid("accepted_by"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("organization_invitations_token_hash_unique").on(table.tokenHash),
    uniqueIndex("organization_invitations_pending_email_unique")
      .on(sql`LOWER(${table.email})`)
      .where(sql`${table.status} = 'pending'`),
    index("organization_invitations_organization_page_idx").on(
      table.organizationId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("organization_invitations_inviter_quota_idx").on(
      table.organizationId,
      table.invitedBy,
      table.createdAt.desc(),
    ),
  ],
);

export type OrganizationInvitation = typeof organizationInvitations.$inferSelect;

export interface InvitationCreationInput {
  invitationId: string;
  organizationId: string;
  email: string;
  tokenHash: string;
  invitedBy: string;
}

export interface InvitationAcceptance {
  patch: Pick<
    OrganizationInvitation,
    "status" | "acceptedBy" | "email" | "expiresAt" | "updatedAt"
  >;
  membership: OrganizationMembership;
}

export function normalizeInvitationEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (!email || email.length > invitationEmailMaxLength || !emailPattern.test(email)) {
    throw organizationErrors.invalidEmail;
  }
  return email;
}

/** 邀请列表不回传完整邮箱。 */
export function maskInvitationEmail(email: string | null): string | null {
  if (email === null) return null;
  const [local, domain] = email.split("@");
  if (local === undefined || domain === undefined) return "***";
  return `${local.slice(0, 1)}***@${domain}`;
}

export function generateInvitationToken(): string {
  const bytes = new Uint8Array(tokenByteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function hashInvitationToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function invitationExpiresAt(now: Date): Date {
  return new Date(now.getTime() + invitationTtlSeconds * 1000);
}

export function buildInvitation(input: InvitationCreationInput, now: Date): OrganizationInvitation {
  return {
    id: input.invitationId,
    organizationId: input.organizationId,
    role: "collaborator",
    email: normalizeInvitationEmail(input.email),
    tokenHash: input.tokenHash,
    status: "pending",
    invitedBy: input.invitedBy,
    expiresAt: invitationExpiresAt(now),
    deliveryStatus: "queued",
    deliveryAttempts: 0,
    sentAt: null,
    firstOpenedAt: null,
    acceptedBy: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** 过期在读取路径上惰性判定：本服务没有定时任务翻状态。 */
export function effectiveInvitationStatus(
  invitation: OrganizationInvitation,
  now: Date,
): InvitationStatus {
  if (invitation.status !== "pending") return invitation.status;
  return invitation.expiresAt.getTime() <= now.getTime() ? "expired" : "pending";
}

export function canResendInvitation(invitation: OrganizationInvitation, now: Date): boolean {
  const status = effectiveInvitationStatus(invitation, now);
  if (status === "accepted" || status === "revoked") return false;
  if (invitation.deliveryAttempts === 0) return true;
  const lastAttempt = invitation.sentAt ?? invitation.updatedAt;
  return now.getTime() - lastAttempt.getTime() >= invitationResendCooldownSeconds * 1000;
}

export function planInvitationAccept(
  invitation: OrganizationInvitation,
  hubUserId: string,
  now: Date,
): InvitationAcceptance {
  if (effectiveInvitationStatus(invitation, now) !== "pending") {
    throw organizationErrors.invitationNotAcceptable;
  }
  return {
    patch: {
      status: "accepted",
      acceptedBy: hubUserId,
      email: null,
      expiresAt: invitation.expiresAt,
      updatedAt: now,
    },
    membership: {
      id: crypto.randomUUID(),
      organizationId: invitation.organizationId,
      hubUserId,
      role: invitation.role satisfies OrganizationRole,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    },
  };
}
