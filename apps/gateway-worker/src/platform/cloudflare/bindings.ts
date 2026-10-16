export interface ServiceBinding {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface GatewayBindings {
  USER_SERVICE: ServiceBinding;
  HUB_SERVICE: ServiceBinding;
  AI_SERVICE: ServiceBinding;
  VERSION?: string;
  UPSTREAM_TIMEOUT_MS?: string;
}
