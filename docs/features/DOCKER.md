# Docker Compose 部署

Docker Compose 模式用于在一台机器上启动完整 Wayline 后端，不依赖 Cloudflare。User 与 Hub
使用本地 PostgreSQL；调用对象存储业务接口时 OSS Worker 仍连接 Supabase Storage：

```text
localhost:8080
      │
   Gateway
   ├── /user/* ──> User ──> PostgreSQL
   ├── /hub/*  ──> Hub  ──> PostgreSQL
   ├── /ai/*   ──> AI
   └── /oss/*  ──> OSS  ──> Supabase Storage
```

Gateway 是唯一公开的应用容器；User、Hub、AI、OSS 只连接 Compose 私有网络。PostgreSQL
只绑定宿主机回环地址，便于本地调试。

## 前置条件

- Docker Engine 与 Docker Compose v2；
- OpenSSL；
- Go（首次运行 migration 时安装固定版本的 `golang-migrate`）；
- 首次构建镜像时可访问 npm registry、Go module proxy 和 Docker registry。

## 启动

```bash
make up
```

第一次运行时，Makefile 会：

1. 从 `.env.example` 创建被 Git 忽略的 `.env.compose`；
2. 生成被 Git 忽略的本地 RS256 私钥 `secrets/jwt_private_key.pem`；
3. 校验 Compose 模型；
4. 构建包含五个 Node.js bundle 的共享镜像；
5. 启动 PostgreSQL、User、Hub、AI、OSS、Gateway，并等待健康检查通过；
6. 使用 `golang-migrate` 执行 User 与 Hub 数据库 migration。

可以先修改 `.env.compose` 中的端口、数据库密码、JWT contract 或超时参数。Compose
通过 `env_file` 将这些配置直接加载到对应容器；`compose.yaml` 只覆盖容器内部服务地址、
数据库连接串和密钥挂载路径等派生值。

OSS Worker 的健康检查不会访问外部存储。需要在 Compose 中实际调用对象 API 时，还要在
`.env.compose` 中填写 `OSS_SUPABASE_URL`、`OSS_SUPABASE_SECRET_KEY` 和 `OSS_BUCKET`；默认
占位配置只能用于启动服务和运行本地健康检查。`OSS_INTERNAL_API_KEY` 用于内部写接口，不得
发送给浏览器。

## 数据库 migration

`make up` 等待 PostgreSQL 与各服务就绪后，会自动执行 `make db-migrate user docker` 和
`make db-migrate hub docker`。也可以随时手工执行其中一个命令；每次只执行指定文件夹内
尚未应用的 `*.up.sql`，当前包括：

- `migrations/user/000001_init-user-model.up.sql`
- `migrations/hub/000001_init-organization-model.up.sql`

迁移由 `golang-migrate` 执行，每个文件夹分别使用
`public.schema_migrations_<folder>` 记录版本和 dirty 状态。已经发布的 migration 文件不得
原地修改，后续数据库变化必须新增 migration。连接信息来自 `.env.compose` 的
`POSTGRES_*` 配置。`make clean` 会删除本地 PostgreSQL 数据卷，下次 `make up` 将重新创建
数据库并执行全部 migration。

## 验证

```bash
curl http://localhost:8080/healthz
curl http://localhost:8080/user/healthz
curl http://localhost:8080/hub/healthz
curl http://localhost:8080/ai/healthz
curl http://localhost:8080/oss/healthz
curl http://localhost:8080/user/.well-known/jwks.json
```

完整的 curl 冒烟测试会通过 Gateway 覆盖所有当前 API、注册登录、Refresh JWT 换取新 Access
JWT、鉴权和主要错误分支：

```bash
make smoke
```

可以通过 `BASE_URL` 测试非默认地址，例如
`BASE_URL=https://api.example.com make smoke`。测试会创建一个使用唯一邮箱的本地 Hub 用户。

## 常用命令

```bash
make ps
make logs
make logs SERVICE=user
make smoke
make restart
make down
make clean       # 包含本地 PostgreSQL 数据卷
make docker-build
make compose-config
```

也可以指定其他环境文件：

```bash
make up ENV_FILE=.env.compose.production
```

`ENV_FILE` 同时用于 Compose 模型插值和容器的 `env_file`。环境文件只包含普通配置；JWT
私钥始终通过 Compose secret 文件挂载，不进入镜像或环境变量。

## 两种运行时 adapter

- Cloudflare：`src/index.ts` 使用 Workers Fetch handler、Service Binding 与 Hyperdrive。
- Docker：`src/docker.ts` 使用 `@hono/node-server`、内部 HTTP 和直接 PostgreSQL 连接。

两种入口复用同一套 `module` 和 Hono controller；只有 `platform` adapter 不同。
