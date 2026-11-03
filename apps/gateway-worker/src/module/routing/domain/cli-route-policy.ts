export type CliHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface CliRouteRule {
  readonly method: CliHttpMethod;
  readonly pattern: RegExp;
  /** 为 true 时要求查询串携带 organization_id，把 CLI 数据访问钉在单个组织内。 */
  readonly organizationBounded?: boolean;
}

const sessionRules: readonly CliRouteRule[] = [
  { method: "GET", pattern: /^\/user\/api\/v1\/user\/cli\/session$/u },
  { method: "DELETE", pattern: /^\/user\/api\/v1\/user\/cli\/session$/u },
];

const resourceRules: readonly CliRouteRule[] = [
  { method: "GET", pattern: /^\/hub\/api\/v1\/organizations(?:\/[^/]+)?$/u },
  {
    method: "GET",
    pattern:
      /^\/hub\/api\/v1\/organizations\/[^/]+\/(?:task-groups|delivery-requests|service-point-account|service-point-entries)$/u,
  },
  {
    method: "POST",
    pattern: /^\/hub\/api\/v1\/organizations\/[^/]+\/(?:task-groups|delivery-requests)$/u,
  },
  { method: "PATCH", pattern: /^\/hub\/api\/v1\/task-groups\/[^/]+$/u, organizationBounded: true },
  { method: "DELETE", pattern: /^\/hub\/api\/v1\/task-groups\/[^/]+$/u, organizationBounded: true },
  {
    method: "GET",
    pattern: /^\/hub\/api\/v1\/delivery-requests\/[^/]+$/u,
    organizationBounded: true,
  },
  {
    method: "PATCH",
    pattern: /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/content$/u,
    organizationBounded: true,
  },
  {
    method: "PUT",
    pattern: /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/task-group$/u,
    organizationBounded: true,
  },
  {
    method: "GET",
    pattern:
      /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/(?:context|versions|version-diff|changes|task-graph|task-execution|deductions|service-point-usage)$/u,
    organizationBounded: true,
  },
  {
    method: "POST",
    pattern: /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/(?:version-submissions|changes)$/u,
    organizationBounded: true,
  },
  {
    method: "GET",
    pattern: /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/versions\/[^/]+$/u,
    organizationBounded: true,
  },
  {
    method: "GET",
    pattern: /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/changes\/[^/]+$/u,
    organizationBounded: true,
  },
  {
    method: "POST",
    pattern: /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/changes\/[^/]+\/commands$/u,
    organizationBounded: true,
  },
  {
    method: "GET",
    pattern:
      /^\/hub\/api\/v1\/delivery-requests\/[^/]+\/task-graph\/nodes\/[^/]+\/(?:comments|deductions)$/u,
    organizationBounded: true,
  },
  { method: "GET", pattern: /^\/hub\/api\/v1\/developer-profiles(?:\/[^/]+)?$/u },
];

export const cliRouteRules: readonly CliRouteRule[] = [...sessionRules, ...resourceRules];

export function isCliRouteAllowed(method: string, url: URL): boolean {
  return cliRouteRules.some(
    (rule) =>
      method === rule.method &&
      rule.pattern.test(url.pathname) &&
      (!rule.organizationBounded || Boolean(url.searchParams.get("organization_id"))),
  );
}
