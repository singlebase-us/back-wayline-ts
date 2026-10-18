# Cloudflare 与 Supabase 环境

本项目使用两个持久环境：`dev` 和 `prod`。Wrangler 会分别部署
`back-wayline-<service>-dev` 与 `back-wayline-<service>-prod`；只有 Gateway 对公网提供
入口，其他 Worker 仅通过 Service Binding 被调用。

## 配置边界

- `.env.dev`、`.env.prod`：本机部署凭证、Supabase URL 和分环境配置的输入源，不提交；
- `wrangler.jsonc`：由 `make cf-config` 同步非敏感配置并提交；
- Cloudflare Secret：`USER_JWT_PRIVATE_KEY_PEM`，不写入 `.env` 或 `wrangler.jsonc`；
- `secrets/jwt_private_key.<environment>.pem`：本机 JWT 私钥，不提交。

## 命名规则

微服务使用的环境变量、Cloudflare Secret 和 Binding 统一采用 `S_E`：`S` 是消费该配置的
微服务，`E` 是配置语义。例如：

- User：`USER_JWT_ISSUER`、`USER_DATABASE`、`USER_JWT_PRIVATE_KEY_PEM`；
- Hub：`HUB_DATABASE`；
- Gateway：`GATEWAY_UPSTREAM_TIMEOUT_MS`、`GATEWAY_USER_SERVICE`。

同一 JWT contract 被 User 和 Gateway 分别消费，因此分别配置 `USER_JWT_ISSUER` 与
`GATEWAY_JWT_ISSUER`，同步脚本会校验两者一致。Cloudflare CLI、Supabase migration、
PostgreSQL 和 Compose 等平台或工具级变量不属于单个业务微服务，保持平台前缀。

从模板初始化本机文件：

```bash
cp .env.example .env.dev
cp .env.example .env.prod
```

复制后，将 `.env.prod` 的 `GATEWAY_WORKERS_DEV` 改为 `false`，并将 JWT issuer、audience、
key ID、Supabase Project、Hyperdrive ID 和 Cloudflare token 全部替换为 PROD 专用值。

编辑任一环境文件后，必须人工运行：

```bash
make cf-config
```

该命令同时读取 `.env.dev` 和 `.env.prod`，同步以下内容：

- User/Hub Hyperdrive ID；
- Gateway 是否开放 `workers.dev` 及可选 Custom Domain；
- JWT issuer、audience、key ID、TTL；
- Gateway 超时、版本号、Service Binding 目标；
- User Worker 的 bcrypt cost。

`CLOUDFLARE_API_TOKEN`、Supabase URL 等敏感值不会写入 Wrangler。JWT 私钥通过
Cloudflare Secret 单独上传。`cloud-deploy` 不会自动执行同步；没有显式运行
`make cf-config` 的修改不会进入 Wrangler 配置。同步脚本采用公开字段白名单，并在写入
前检测敏感字段名及其实际值；检测到泄露风险时会直接失败且不改写任何 Wrangler 文件。

## 首次连接 DEV Supabase

### 1. 填写本机环境

在 Supabase Dashboard 的 Connect 面板分别复制连接串：migration 使用 IPv4 可达、端口为
5432 的 **Session pooler**；Cloudflare Hyperdrive 使用 **Direct connection**，不要叠加
Supavisor。将当前 Supabase Project 作为 DEV：

```dotenv
CLOUDFLARE_ACCOUNT_ID="Cloudflare account ID"
CLOUDFLARE_API_TOKEN="具备 Workers 与 Hyperdrive 编辑权限的 token"
SUPABASE_MIGRATION_DATABASE_URL="postgresql://postgres.<project-ref>:...@<pooler-host>:5432/postgres?sslmode=require"
USER_SUPABASE_DATABASE_URL="postgresql://...@db.<project-ref>.supabase.co:5432/postgres?sslmode=require"
HUB_SUPABASE_DATABASE_URL="postgresql://...@db.<project-ref>.supabase.co:5432/postgres?sslmode=require"
```

DEV 初次联通时，三个 URL 可以暂时使用同一个数据库所有者连接。正式部署前，应为
User 和 Hub 创建只访问各自 schema 的登录角色，并将后两个 URL 改为对应角色的 Direct
connection URL。Prod 不允许复用 DEV Project、密码或 Cloudflare token。

### 2. 执行数据库 migration

使用环境对应的 `SUPABASE_MIGRATION_DATABASE_URL` 执行尚未应用的 migration：

```bash
make db-migrate user dev
make db-migrate hub dev
```

迁移由固定版本的 `golang-migrate` 执行。每个文件夹分别使用
`public.schema_migrations_<folder>` 记录版本和 dirty 状态，因此 User 与 Hub 可以拥有独立
版本序列。

### 3. 创建 Hyperdrive

User 和 Hub 使用独立 Hyperdrive 配置。创建命令默认关闭 SQL 查询缓存，因为身份、权限
和写后读必须看到最新数据：

```bash
make cloud-hyperdrive-user WAYLINE_CLOUD_ENV=dev
make cloud-hyperdrive-hub WAYLINE_CLOUD_ENV=dev
```

将两个命令输出的 `id` 分别写入 `.env.dev`：

- `USER_HYPERDRIVE_ID`；
- `HUB_HYPERDRIVE_ID`。

随后同步 Wrangler 配置：

```bash
make cf-config
```

Hyperdrive 连接 Supabase 时使用 Direct connection URL；不要在 Hyperdrive 前面再叠加
Supavisor。

### 4. 创建并上传 JWT 私钥

DEV 和 PROD 必须使用不同密钥：

```bash
make cloud-key WAYLINE_CLOUD_ENV=dev
make cloud-secret WAYLINE_CLOUD_ENV=dev
```

私钥只上传到 `back-wayline-user-dev` 的 `USER_JWT_PRIVATE_KEY_PEM` Secret。Gateway 通过 User
Worker 的 JWKS 接口获得公钥。

### 5. 部署

部署顺序固定为 User、Hub、AI、Gateway：

```bash
make deploy dev
```

DEV Gateway 开启 `workers.dev`，首次部署后可直接使用 Wrangler 输出的 URL 测试。User、
Hub、AI 均关闭 `workers.dev` 和预览 URL。Prod Gateway 默认也关闭 `workers.dev`，接入
正式 Custom Domain 后再发布：

```bash
make db-migrate user prod
make db-migrate hub prod
make deploy prod
```

发布 Prod 前必须完成：独立 Supabase Project、独立 Hyperdrive ID、独立 JWT 私钥、正式
域名，以及可回滚的数据库 migration 流程。
