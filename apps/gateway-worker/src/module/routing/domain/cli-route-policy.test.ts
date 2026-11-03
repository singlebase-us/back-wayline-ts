import { describe, expect, it } from "vitest";
import { isCliRouteAllowed } from "./cli-route-policy";

function url(path: string): URL {
  return new URL(`https://gateway.example${path}`);
}

describe("CLI route policy", () => {
  it("allows session reads and deletion but not other methods", () => {
    expect(isCliRouteAllowed("GET", url("/user/api/v1/user/cli/session"))).toBe(true);
    expect(isCliRouteAllowed("DELETE", url("/user/api/v1/user/cli/session"))).toBe(true);
    expect(isCliRouteAllowed("POST", url("/user/api/v1/user/cli/session"))).toBe(false);
  });

  it("allows unbounded organization and profile reads", () => {
    expect(isCliRouteAllowed("GET", url("/hub/api/v1/organizations"))).toBe(true);
    expect(isCliRouteAllowed("GET", url("/hub/api/v1/developer-profiles/abc"))).toBe(true);
  });

  it("requires organization_id for resource-scoped routes", () => {
    const path = "/hub/api/v1/delivery-requests/10000000-0000-4000-8000-000000000001";
    expect(isCliRouteAllowed("GET", url(path))).toBe(false);
    expect(isCliRouteAllowed("GET", url(`${path}?organization_id=1`))).toBe(true);
  });

  it("denies methods without a matching rule", () => {
    expect(isCliRouteAllowed("DELETE", url("/hub/api/v1/organizations"))).toBe(false);
    expect(isCliRouteAllowed("POST", url("/hub/api/v1/admin/login"))).toBe(false);
  });

  it("denies path-shape lookalikes", () => {
    expect(isCliRouteAllowed("GET", url("/hub/api/v1/delivery-requests/1/versions/2/extra"))).toBe(
      false,
    );
    expect(
      isCliRouteAllowed(
        "GET",
        url("/hub/api/v1/delivery-requests/1/task-graph/nodes/2/comments?organization_id=1"),
      ),
    ).toBe(true);
  });

  it("allows read-only service point routes and keeps writes admin-only", () => {
    const organization = "/hub/api/v1/organizations/10000000-0000-4000-8000-000000000001";
    const request = "/hub/api/v1/delivery-requests/10000000-0000-4000-8000-000000000002";
    expect(isCliRouteAllowed("GET", url(`${organization}/service-point-account`))).toBe(true);
    expect(isCliRouteAllowed("GET", url(`${organization}/service-point-entries`))).toBe(true);
    expect(isCliRouteAllowed("POST", url(`${organization}/service-point-entries`))).toBe(false);
    for (const suffix of ["deductions", "service-point-usage", "task-graph/nodes/n_A/deductions"]) {
      expect(isCliRouteAllowed("GET", url(`${request}/${suffix}`))).toBe(false);
      expect(isCliRouteAllowed("GET", url(`${request}/${suffix}?organization_id=1`))).toBe(true);
    }
    expect(
      isCliRouteAllowed(
        "POST",
        url(`${request}/task-graph/nodes/n_A/deductions?organization_id=1`),
      ),
    ).toBe(false);
  });
});
