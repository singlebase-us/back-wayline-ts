import { fetchUserWorker, type UserBindings } from "./platform/bootstrap/app";

export default {
  async fetch(
    request: Request,
    env: UserBindings,
    executionContext: ExecutionContext,
  ): Promise<Response> {
    return await fetchUserWorker(request, env, executionContext);
  },
};
