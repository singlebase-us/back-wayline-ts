# back-wayline-ts

Wayline 后端 TypeScript/Hono 微服务 monorepo。

每个 Worker 均采用与原 Go 项目对应的 DDD 分层：`src/module/<domain>/{domain,app,service,controller,infra}` 与 `src/platform`。详细依赖规则见 [DDD 分层约定](./docs/architecture/DDD.md)。

## 服务

- `gateway-worker`：唯一公网入口、JWT 身份解析和 Service Binding 路由；
- `user-worker`：Hub/Admin 用户、密码认证、RS256 JWT 和 JWKS；
- `hub-worker`：Hub 组织领域边界；
- `ai-worker`：AI 领域边界。

## 本地质量检查

```bash
pnpm install
pnpm check
```

`build` 只执行 Wrangler dry-run，不会部署。测试默认使用内存实现和模拟
Service Bindings，不连接真实 Cloudflare 或 Supabase。

迁移边界和验收标准见 [docs/MIGRATION_PLAN.md](./docs/MIGRATION_PLAN.md)。
逐项行为对账见 [docs/COMPATIBILITY.md](./docs/COMPATIBILITY.md)，环境绑定及后续
人工接入事项见 [docs/OPERATIONS.md](./docs/OPERATIONS.md)。

## API 文档

controller 使用 `@hono/zod-openapi` 声明请求、响应与运行时校验。生成方式延续 Go
项目的工作流：

```bash
make api
```

命令会为每个服务生成 `openapi/<service>/swagger.json` 和 `swagger.yaml`。详细约定见
[OpenAPI 生成](./docs/features/OPENAPI.md)。

## Docker Compose

安装 Docker Compose v2 与 OpenSSL 后，可一次启动 PostgreSQL 和全部四个后端服务：

```bash
make up
```

Gateway 默认监听 `http://localhost:8080`。完整拓扑、初始化和管理命令见
[Docker Compose 部署](./docs/features/DOCKER.md)。

## 安全边界

- `gateway-worker` 是唯一预期公开的 Worker；User、Hub、AI 配置均关闭
  `workers.dev` 与预览 URL，只允许通过 Service Binding 访问。
- Hyperdrive ID 目前固定为全零占位符，JWT 私钥不进入仓库。
- 管理员初始化工具默认拒绝写数据库，必须提供完整配置与显式写入确认才会运行。
- 本仓库的默认测试和构建命令不会访问 Cloudflare 或 Supabase。
