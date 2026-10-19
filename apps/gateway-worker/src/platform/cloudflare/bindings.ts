export interface ServiceBinding {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface GatewayBindings {
  GATEWAY_USER_SERVICE: ServiceBinding;
  GATEWAY_HUB_SERVICE: ServiceBinding;
  GATEWAY_AI_SERVICE: ServiceBinding;
  GATEWAY_OSS_SERVICE: ServiceBinding;
  GATEWAY_VERSION?: string;
  GATEWAY_UPSTREAM_TIMEOUT_MS?: string;
}
