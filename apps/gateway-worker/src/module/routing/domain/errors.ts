export type GatewayErrorStatus = 403 | 404 | 502 | 503 | 504;

export class GatewayRoutingError extends Error {
  constructor(
    readonly code: string,
    readonly status: GatewayErrorStatus,
    readonly publicMessage: string,
  ) {
    super(publicMessage);
    this.name = "GatewayRoutingError";
  }
}

export const gatewayErrors = {
  rootForbidden: new GatewayRoutingError("gateway_root_forbidden", 503, "forbidden"),
  cliRouteForbidden: new GatewayRoutingError(
    "gateway_cli_route_forbidden",
    403,
    "CLI credentials cannot access this route",
  ),
  agentRouteForbidden: new GatewayRoutingError(
    "gateway_agent_route_forbidden",
    403,
    "Agent API requires CLI credentials",
  ),
  routeNotFound: new GatewayRoutingError("gateway_route_not_found", 404, "route not found"),
  upstreamUnavailable: new GatewayRoutingError(
    "gateway_upstream_unavailable",
    502,
    "upstream service is unavailable",
  ),
  upstreamTimeout: new GatewayRoutingError(
    "gateway_upstream_timeout",
    504,
    "upstream service timed out",
  ),
} as const;
