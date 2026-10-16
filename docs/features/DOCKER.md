# Docker Compose 部署

Docker Compose 模式用于在一台机器上启动完整 Wayline 后端，不依赖 Cloudflare 或
Supabase：

```text
localhost:8080
      │
   Gateway
   ├── /user/* ──> User ──> PostgreSQL
   ├── /hub/*  ──> Hub  ──> PostgreSQL
   └── /ai/*   ──> AI
```

Gateway 是唯一公开的应用容器；User、Hub、AI 只连接 Compose 私有网络。PostgreSQL
只绑定宿主机回环地址，便于本地调试。

## 前置条件

- Docker Engine 与 Docker Compose v2；
- OpenSSL；
- 首次构建镜像时可访问 npm registry 和 Docker registry。

## 启动

```bash
make up
```

第一次运行时，Makefile 会：

1. 从 `.env.compose.example` 创建被 Git 忽略的 `.env.compose`；
2. 生成被 Git 忽略的本地 RS256 私钥 `secrets/jwt_private_key.pem`；
3. 校验 Compose 模型；
4. 构建包含四个 Node.js bundle 的共享镜像；
5. 启动 PostgreSQL、User、Hub、AI、Gateway，并等待健康检查通过。

可以先修改 `.env.compose` 中的端口、数据库密码、JWT contract 或超时参数。Compose
通过 `env_file` 将这些配置直接加载到对应容器；`compose.yaml` 只覆盖容器内部服务地址、
数据库连接串和密钥挂载路径等派生值。

## 数据库初始化

Compose 将整个 `migrations/` 目录只读挂载到 PostgreSQL 初始化目录。数据卷第一次创建
时，`migrations/000000_apply-up-migrations.sh` 按服务目录和文件名字典序执行所有
`*.up.sql`，当前包括：

- `migrations/user/000001_init-user-model.up.sql`
- `migrations/hub/000001_init-organization-model.up.sql`

该机制仅负责新的本地数据卷。已有数据卷不会重复执行初始化 SQL；后续版本化 migration
仍应使用独立迁移流程。`make clean` 会删除本地 PostgreSQL 数据卷，下次 `make up` 将重新
初始化数据库。

## 验证

```bash
curl http://localhost:8080/healthz
curl http://localhost:8080/user/healthz
curl http://localhost:8080/hub/healthz
curl http://localhost:8080/ai/healthz
curl http://localhost:8080/user/.well-known/jwks.json
```

完整的 curl 冒烟测试会通过 Gateway 覆盖所有当前 API、注册登录、JWT 鉴权和主要错误分支：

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
