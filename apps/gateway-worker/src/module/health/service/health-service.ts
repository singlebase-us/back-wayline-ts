import type { GatewayHealthResponse } from "../app/health-dto";

export class HealthService {
  status(version: string | undefined): GatewayHealthResponse {
    return {
      status: "ok",
      service: "back-wayline-gateway",
      version: version ?? "dev",
    };
  }
}
