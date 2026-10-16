export type OrganizationStatus = "active" | "suspended" | "archived";

export interface Organization {
  id: string;
  ownerHubUserId: string;
  name: string;
  status: OrganizationStatus;
  createdAt?: Date;
  updatedAt?: Date;
}
