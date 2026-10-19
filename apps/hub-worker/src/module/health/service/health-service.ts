import type { HealthResponse } from "../app/health-dto";
import { HealthUnavailableError } from "../domain/error";
import type { DatabasePinger } from "../domain/health";

export class HealthService {
  constructor(private readonly database: DatabasePinger) {}

  live(): HealthResponse {
    return { status: "ok" };
  }

  async ready(): Promise<HealthResponse> {
    try {
      await this.database.ping();
      return { status: "ok" };
    } catch (error) {
      throw new HealthUnavailableError({ cause: error });
    }
  }
}
