import type { RouteTarget } from "./route";

/**
 * CLI 凭据只转发给自行按接口声明 CLI 访问的服务。
 *
 * 逐接口的放行由下游服务在取身份时声明（默认拒绝，见 `@wayline/common/identity`
 * 的 `resolveTrustedActor`）；Gateway 只负责注入可信的 `X-Auth-Client-ID` /
 * `X-Auth-Session-ID`，并拦住尚未实现该约定的服务。新增服务默认不接收 CLI 凭据。
 */
const cliAwareTargets: ReadonlySet<RouteTarget> = new Set<RouteTarget>(["user", "hub"]);

export function acceptsCliCredentials(target: RouteTarget): boolean {
  return cliAwareTargets.has(target);
}
