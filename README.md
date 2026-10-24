# back-wayline-ts

Wayline 后端 TypeScript/Hono 微服务 monorepo。

每个 Worker 均采用与原 Go 项目对应的 DDD 分层：`src/module/<domain>/{domain,app,service,controller,infra}` 与 `src/platform`。详细依赖规则见 [DDD 分层约定](./docs/architecture/DDD.md)。

## 服务

- `gateway-worker`：唯一公网入口、JWT 身份解析和 Service Binding 路由；
- `user-worker`：Hub/Admin 用户、密码与 Google/GitHub OAuth 认证、RS256 JWT 和 JWKS、CLI
  设备授权与会话；
- `hub-worker`：Hub 组织、成员与邀请、Developer Profile、审计，以及交付需求与 Task Graph
  版本/执行/评论工作流；
- `ai-worker`：已废弃的 AI 服务边界；源码暂时保留，产品流程不再依赖，也不承载新功能，但仍
  随 `make deploy` 部署、随 `make db-migrate ai` 迁移，直到正式下线；
- `oss-worker`：Supabase Storage 防腐层、对象路径授权和签名 URL。

## 本地质量检查

```bash
pnpm install
pnpm check
```

`build` 只执行 Wrangler dry-run，不会部署。默认测试在 Repository、Service Binding 和第三方
服务 port 上使用按用例配置的 mock，不维护通用 In-Memory Repository，也不连接真实
PostgreSQL、Cloudflare 或 Supabase。

真实 PostgreSQL 契约测试（`*.postgres.test.ts`）覆盖 AI Worker 的仓库契约与 Hub Worker 的邀请、
工作流契约，必须使用独立测试库执行：

```bash
AI_TEST_DATABASE_URL=postgresql://user:password@localhost:5432/wayline_ai_test \
HUB_TEST_DATABASE_URL=postgresql://user:password@localhost:5432/wayline_hub_test \
  pnpm test:postgres-contract
```

两个变量分别被各自服务的用例读取，数据库名必须以 `_test` 结尾。该命令会删除并重建测试库中的
对应 schema，缺少连接配置时会直接失败，不会静默跳过；只配置其中一个时，另一个服务的用例仍会
失败而不是跳过。

产品范围和验收标准见 [工作台 PRD](./docs/prd/prd.md)，User Worker 的当前设计与实施状态见
[User Worker 软件设计说明](./docs/sdd/sdd-user.md)。Hub Worker 的领域与装配见
[Hub 软件设计说明](./docs/sdd/sdd-hub.md) 与 [Hub API 契约](./docs/sdd/api-hub.md)，交付需求的
图与版本契约见 [Task Graph 契约](./docs/features/graph-structure.md)。

Cloudflare 的 DEV/PROD 环境、Supabase、Hyperdrive 和部署步骤见
[Cloudflare 与 Supabase 环境](./docs/features/CLOUDFLARE.md)。
对象存储的 Bucket、Secret、部署和 API 使用方式见
[Supabase 对象存储](./docs/features/OSS.md)。
Google/GitHub 应用创建、环境变量和前端交换流程见
[Google 与 GitHub OAuth](./docs/features/OAUTH.md)。

常用环境命令：

```bash
make db-migrate user docker
make db-migrate hub docker
make db-migrate ai docker
make db-migrate user dev
make db-migrate hub dev
make db-migrate ai dev
make db-migrate user prod
make db-migrate hub prod
make db-migrate ai prod
make admin-create dev
make deploy dev
make deploy prod
```

## API 文档

controller 使用 `@hono/zod-openapi` 声明请求、响应与运行时校验。生成方式延续 Go
项目的工作流：

```bash
make api
```

命令会在本地为每个服务生成 `openapi/<service>/swagger.json` 和 `swagger.yaml`。`openapi/`
是可随时重建的产物目录，已被 Git 忽略且不纳入版本控制。详细约定见
[OpenAPI 生成](./docs/features/OPENAPI.md)。

## Docker Compose

安装 Docker Compose v2、OpenSSL 与 Go 后，可一次启动 PostgreSQL 和全部五个后端服务：

```bash
make up
```

Gateway 默认监听 `http://localhost:8080`。完整拓扑、初始化和管理命令见
[Docker Compose 部署](./docs/features/DOCKER.md)。

## 安全边界

- `gateway-worker` 是唯一预期公开的 Worker；User、Hub、AI、OSS 配置均关闭
  `workers.dev` 与预览 URL，只允许通过 Service Binding 访问。
- DEV/PROD Hyperdrive ID 与 `HUB_KV_NAMESPACE_ID` 初始为全零占位符，创建资源后写入对应
  `.env`；`wrangler.jsonc`
  由模板和 `.env` 动态生成且不进入仓库，JWT 私钥也不进入仓库。
- 管理员初始化工具默认拒绝写数据库，必须提供完整配置与显式写入确认才会运行。
- 本仓库的默认测试和构建命令不会访问 Cloudflare 或 Supabase。
