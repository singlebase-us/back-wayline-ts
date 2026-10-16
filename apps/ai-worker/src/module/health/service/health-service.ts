import type { HealthResponse } from "../app/health-dto";

export class HealthService {
  status(): HealthResponse {
    return { status: "ok" };
  }
}
