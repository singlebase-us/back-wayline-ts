# Wayline TypeScript 微服务迁移计划

## 目标

将现有 Wayline 后端服务迁移到一个名为 `back-wayline-ts` 的 TypeScript
monorepo。HTTP 服务统一使用 Hono，并以 Cloudflare Workers 的 Fetch 与
Service Binding 模型作为部署边界。

本阶段只实现代码、配置、本地模拟和测试。未经项目负责人明确允许，不执行
任何会登录、部署、创建、修改或访问真实 Cloudflare/Supabase 资源的操作。

## 当前系统盘点

| 现有目录                  | 当前能力                                                    | 迁移目标                          |
| ------------------------- | ----------------------------------------------------------- | --------------------------------- |
| `back-wayline-gateway`    | Go/Gin 网关、RS256 JWT 校验、可信身份头、反向代理、健康检查 | `apps/gateway-worker`             |
| `back-wayline-user`       | Hub 用户注册登录、管理员登录、`me`、JWT/JWKS、PostgreSQL    | `apps/user-worker`                |
| `back-wayline-hub-system` | Organization 初始 migration，无运行服务                     | `apps/hub-worker` + Hub migration |
| `back-wayline-ai`         | 空目录                                                      | `apps/ai-worker` 可运行边界       |

## 已确认的迁移原则

1. 保留微服务部署边界，不合并为模块化单体。
2. 所有 HTTP 服务使用 Hono 和 Web Standard API。
3. Gateway 是唯一公网 API 入口；下游 Worker 通过 Service Bindings 访问。
4. 本轮保持现有自建 JWT 行为，不擅自切换 Supabase Auth：
   - HubUser 与 AdminUser 仍是两套身份；
   - User Worker 使用 RS256 签发 JWT 并发布 JWKS；
   - Gateway 验证 JWT 后注入 `X-User-ID` 或 `X-Admin-ID`；
   - 无效 JWT 仍作为匿名请求转发；
   - 下游不接收原始 `Authorization`。
5. Supabase 在代码中只被视为兼容 PostgreSQL 的托管目标。本阶段不调用其 API。
6. 数据表继续按服务拥有 Schema；禁止跨服务直接写表。
7. 迁移以现有 API 与错误语义兼容为第一优先，新增业务能力单独规划。

## 目标结构

```text
back-wayline-ts/
├── apps/
│   ├── gateway-worker/
│   ├── user-worker/
│   ├── hub-worker/
│   └── ai-worker/
├── packages/
│   ├── contracts/
│   ├── platform/
│   └── testing/
├── migrations/
│   ├── user/
│   └── hub/
└── docs/
```

每个 Worker 内部统一为 `src/module/<domain>/{domain,app,service,controller,infra}`
与 `src/platform`，不额外增加 `internal` 目录。没有实际职责的层不创建空目录。

共享包只包含跨服务契约、HTTP 基础设施、可观测性原语和测试工具，不共享领域
Repository、数据库模型或业务 Service。

## API 兼容基线

### Gateway

- `GET /healthz`
- `GET /readyz`
- `GET /api/v1/health`
- `/user/*` 去除 `/user` 后转发给 User Worker
- `/hub/*` 去除 `/hub` 后转发给 Hub Worker
- `/ai/*` 去除 `/ai` 后转发给 AI Worker
- `/` 返回 `503 gateway_root_forbidden`
- 未匹配路由返回 `404 gateway_route_not_found`

### User

- `GET /.well-known/jwks.json`
- `POST /api/v1/hub/register`
- `POST /api/v1/hub/login`
- `GET /api/v1/hub/me`
- `POST /api/v1/admin/login`
- `GET /healthz`
- `GET /readyz`
- `GET /api/v1/health`

### Hub / AI

当前没有已实现业务 HTTP API。本轮提供健康检查、明确的服务边界和 Hub
Organization 数据迁移，不虚构尚未确认的业务接口。

## 实施阶段

### 阶段 1：仓库与工具链

- pnpm workspace；
- TypeScript strict mode；
- Vitest；
- ESLint/Prettier；
- Wrangler 配置与生成类型；
- 所有远端标识使用占位符，不执行部署。

### 阶段 2：Gateway

- Request ID、结构化日志、错误恢复；
- 可信身份头清理；
- RS256/JWKS 验证与缓存；
- Service Binding 路由和路径重写；
- 健康检查与错误兼容；
- 模拟 Service Binding 的集成测试。

### 阶段 3：User

- Zod 输入校验；
- 用户领域与 repository port；
- 内存 repository（测试）；
- PostgreSQL repository（生产适配器，不连接真实数据库）；
- bcrypt 兼容密码哈希；
- RS256 JWT 与 JWKS；
- 当前 API 的端到端测试。

### 阶段 4：Hub / AI

- Hono Worker 入口和健康检查；
- Hub Organization migration 与 repository/domain port；
- AI 服务保留独立 Worker、Queue/模型能力的扩展位置；
- 不提前实现未确认接口。

### 阶段 5：验证与交接

- `pnpm format:check`；
- `pnpm lint`；
- `pnpm typecheck`；
- `pnpm test`；
- `pnpm build`；
- 与 Go API、状态码、错误码、身份语义逐项审计；
- 确认没有真实 Cloudflare/Supabase 操作。

## 完成标准

1. 四个现有服务边界均在 monorepo 中存在并可本地构建。
2. Gateway 和 User 的现有公开行为由自动化测试覆盖并保持兼容。
3. Hub migration 被迁移，AI 空服务被转换为明确可运行边界。
4. 生产适配器只通过注入的 Worker bindings/环境配置访问外部资源。
5. 测试默认只使用内存实现或本地模拟，无任何真实外部调用。
6. 本地质量命令全部通过。

## 明确不在本轮完成的事项

- Cloudflare 登录、资源创建、部署、域名、WAF 或 Secret 配置；
- Supabase 项目创建、Schema 执行、Auth 配置或远端数据库访问；
- 未经确认切换到 Supabase Auth；
- 尚未确认的 Task、Subscription、Worklog、MCP 和 AI 业务接口；
- 删除或改写现有 Go 仓库。
