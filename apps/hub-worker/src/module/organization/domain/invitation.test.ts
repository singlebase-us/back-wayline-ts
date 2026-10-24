import { describe, expect, it } from "vitest";
import { organizationErrors } from "./error";
import {
  buildInvitation,
  canResendInvitation,
  effectiveInvitationStatus,
  generateInvitationToken,
  hashInvitationToken,
  invitationTtlSeconds,
  maskInvitationEmail,
  normalizeInvitationEmail,
  planInvitationAccept,
  type OrganizationInvitation,
} from "./invitation";

const now = new Date("2026-10-19T08:00:00.000Z");
const organizationId = "b7c808f9-7979-4cb5-ac33-79b21c5befdb";
const hubUserId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";

describe("invitation domain", () => {
  it("normalizes the recipient email and rejects unusable values", () => {
    expect(normalizeInvitationEmail("  Alex.Choi@Corp.COM ")).toBe("alex.choi@corp.com");
    for (const value of ["", "   ", "alex@localhost", "alex@corp.", "a b@corp.com"]) {
      expect(() => normalizeInvitationEmail(value)).toThrow(organizationErrors.invalidEmail);
    }
  });

  it("masks the recipient email for list views", () => {
    expect(maskInvitationEmail("alex.choi@corp.com")).toBe("a***@corp.com");
    expect(maskInvitationEmail(null)).toBeNull();
    expect(maskInvitationEmail("broken")).toBe("***");
  });

  it("issues an opaque token and stores only its digest", async () => {
    const token = generateInvitationToken();
    expect(token).toMatch(/^[0-9a-f]{32}$/u);
    expect(generateInvitationToken()).not.toBe(token);

    const digest = await hashInvitationToken(token);
    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(digest).toBe(await hashInvitationToken(token));
    expect(digest).not.toBe(await hashInvitationToken(generateInvitationToken()));
  });

  it("builds a pending collaborator invitation that expires after the TTL", () => {
    const invitation = buildInvitation(
      {
        invitationId: crypto.randomUUID(),
        organizationId,
        email: "Alex@Corp.com",
        tokenHash: "a".repeat(64),
        invitedBy: hubUserId,
      },
      now,
    );

    expect(invitation).toMatchObject({
      organizationId,
      role: "collaborator",
      email: "alex@corp.com",
      status: "pending",
      deliveryStatus: "queued",
      deliveryAttempts: 0,
      acceptedBy: null,
    });
    expect(invitation.expiresAt.getTime()).toBe(now.getTime() + invitationTtlSeconds * 1000);
  });

  it("judges expiry on read without touching terminal states", () => {
    expect(effectiveInvitationStatus(invitation({ status: "pending" }), now)).toBe("pending");
    expect(
      effectiveInvitationStatus(
        invitation({ status: "pending" }),
        new Date("2026-10-27T08:00:00Z"),
      ),
    ).toBe("expired");
    for (const status of ["accepted", "expired", "revoked"] as const) {
      expect(effectiveInvitationStatus(invitation({ status }), now)).toBe(status);
    }
  });

  it("only resends live invitations and observes the delivery cooldown", () => {
    expect(canResendInvitation(invitation({ deliveryAttempts: 0 }), now)).toBe(true);
    expect(
      canResendInvitation(
        invitation({ deliveryAttempts: 1, sentAt: new Date("2026-10-19T08:01:00Z") }),
        new Date("2026-10-19T08:01:30Z"),
      ),
    ).toBe(false);
    expect(
      canResendInvitation(
        invitation({ deliveryAttempts: 1, sentAt: new Date("2026-10-19T08:01:00Z") }),
        new Date("2026-10-19T08:02:00Z"),
      ),
    ).toBe(true);
    expect(canResendInvitation(invitation({ status: "accepted" }), now)).toBe(false);
    expect(canResendInvitation(invitation({ status: "revoked" }), now)).toBe(false);
  });

  it("plans acceptance as a collaborator membership and clears the recipient email", () => {
    const plan = planInvitationAccept(invitation(), hubUserId, now);

    expect(plan.patch).toMatchObject({ status: "accepted", acceptedBy: hubUserId, email: null });
    expect(plan.membership).toMatchObject({
      organizationId,
      hubUserId,
      role: "collaborator",
      isDeleted: false,
    });
  });

  it("refuses to plan acceptance once the invitation is no longer pending", () => {
    expect(() => planInvitationAccept(invitation({ status: "revoked" }), hubUserId, now)).toThrow(
      organizationErrors.invitationNotAcceptable,
    );
    expect(() =>
      planInvitationAccept(invitation(), hubUserId, new Date("2026-10-27T08:00:00Z")),
    ).toThrow(organizationErrors.invitationNotAcceptable);
  });
});

function invitation(overrides: Partial<OrganizationInvitation> = {}): OrganizationInvitation {
  return {
    id: crypto.randomUUID(),
    organizationId,
    role: "collaborator",
    email: "alex@corp.com",
    tokenHash: "a".repeat(64),
    status: "pending",
    invitedBy: hubUserId,
    expiresAt: new Date(now.getTime() + invitationTtlSeconds * 1000),
    deliveryStatus: "queued",
    deliveryAttempts: 0,
    sentAt: null,
    firstOpenedAt: null,
    acceptedBy: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
