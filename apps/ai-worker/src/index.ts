import { fetchAiWorker, type AiBindings } from "./platform/bootstrap/app";

export default {
  async fetch(
    request: Request,
    env: AiBindings,
    executionContext: ExecutionContext,
  ): Promise<Response> {
    return await fetchAiWorker(request, env, executionContext);
  },
};
