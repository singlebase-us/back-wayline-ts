import type { AuditEvent } from "../../audit/domain/audit-event";
import type { DeveloperProfile } from "../../developer-profile/domain/developer-profile";
import type { Organization, OrganizationMembership } from "../../organization/domain/organization";
import type { PageCursor } from "../domain/pagination";

export interface HubState {
  organizations: Organization[];
  memberships: OrganizationMembership[];
  developerProfiles: DeveloperProfile[];
  auditEvents: AuditEvent[];
}

export function createEmptyHubState(): HubState {
  return {
    organizations: [],
    memberships: [],
    developerProfiles: [],
    auditEvents: [],
  };
}

export function beforeCursor(
  value: { createdAt: Date; id: string },
  cursor: PageCursor | undefined,
): boolean {
  if (!cursor) return true;
  const timeComparison = value.createdAt.getTime() - cursor.createdAt.getTime();
  return timeComparison < 0 || (timeComparison === 0 && value.id < cursor.id);
}

export function comparePage(
  left: { createdAt: Date; id: string },
  right: { createdAt: Date; id: string },
): number {
  const timeComparison = right.createdAt.getTime() - left.createdAt.getTime();
  return timeComparison || right.id.localeCompare(left.id);
}
