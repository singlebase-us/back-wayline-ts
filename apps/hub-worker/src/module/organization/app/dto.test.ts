import { describe, expect, it } from "vitest";
import {
  listAdminOrganizationsQuerySchema,
  listOrganizationsQuerySchema,
  updateOrganizationRequestSchema,
} from "./dto";

describe("organization HTTP contracts", () => {
  it("normalizes the admin owner filter for the service boundary", () => {
    expect(
      listAdminOrganizationsQuerySchema.parse({
        limit: "25",
        owner_hub_user_id: "9f723f10-b43b-4a79-9a22-97c1de38cf27",
        status: "active",
      }),
    ).toEqual({
      limit: 25,
      ownerHubUserId: "9f723f10-b43b-4a79-9a22-97c1de38cf27",
      status: "active",
    });
  });

  it("applies pagination defaults without materializing omitted filters", () => {
    expect(listOrganizationsQuerySchema.parse({})).toEqual({ limit: 20 });
  });

  it("rejects an empty organization update", () => {
    expect(updateOrganizationRequestSchema.safeParse({}).success).toBe(false);
  });
});
