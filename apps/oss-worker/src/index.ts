import { fetchOssWorker, type OssBindings } from "./platform/bootstrap/app";

export default {
  async fetch(
    request: Request,
    env: OssBindings,
    executionContext: ExecutionContext,
  ): Promise<Response> {
    return await fetchOssWorker(request, env, executionContext);
  },
};
