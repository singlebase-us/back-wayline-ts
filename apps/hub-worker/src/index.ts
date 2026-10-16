import { fetchHubWorker, type HubBindings } from "./platform/bootstrap/app";

export default {
  async fetch(
    request: Request,
    env: HubBindings,
    executionContext: ExecutionContext,
  ): Promise<Response> {
    return await fetchHubWorker(request, env, executionContext);
  },
};
