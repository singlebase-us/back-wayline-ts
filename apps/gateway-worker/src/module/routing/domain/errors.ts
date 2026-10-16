export type GatewayErrorStatus = 404 | 502 | 503 | 504;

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
