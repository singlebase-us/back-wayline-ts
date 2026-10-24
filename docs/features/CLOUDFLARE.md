# Cloudflare 与 Supabase 环境

本项目使用两个持久环境：`dev` 和 `prod`。Wrangler 会分别部署
`back-wayline-<service>-dev` 与 `back-wayline-<service>-prod`；只有 Gateway 对公网提供
入口，其他 Worker 仅通过 Service Binding 被调用。

## 配置边界

- `.env.dev`、`.env.prod`：本机部署凭证、Supabase migration URL 和所有分环境配置的唯一输入源，不提交；
- `wrangler.template.jsonc`：受版本管理的静态 Worker 结构，不包含任何环境配置；
- `apps/*/wrangler.jsonc`：由模板和 `.env.dev`、`.env.prod` 动态生成，始终忽略且不提交；
- Cloudflare Secret：`USER_JWT_PRIVATE_KEY_PEM`、`USER_CLI_TOKEN_HMAC_SECRET`、
  `USER_OSS_API_KEY`、`HUB_OSS_API_KEY`、
  `OSS_SUPABASE_SECRET_KEY` 与 `OSS_INTERNAL_API_KEY`，均不写入 `wrangler.jsonc`；
  启用组织邀请邮件时还要追加 `HUB_RESEND_API_KEY`（源值 `RESEND_API_KEY`，见下文）；
- `secrets/jwt_private_key.<environment>.pem`：本机 JWT 私钥，不提交。

## 命名规则

微服务使用的环境变量、Cloudflare Secret 和 Binding 统一采用 `S_E`：`S` 是消费该配置的
微服务，`E` 是配置语义。例如：

- User：`USER_JWT_ISSUER`、`USER_DATABASE`、`USER_JWT_PRIVATE_KEY_PEM`；
- Hub：`HUB_DATABASE`、`HUB_OSS_SERVICE`、`HUB_OSS_API_KEY`、`HUB_CACHE`；
- Gateway：`GATEWAY_UPSTREAM_TIMEOUT_MS`、`GATEWAY_USER_SERVICE`。
- OSS：`OSS_SUPABASE_URL`、`OSS_SUPABASE_SECRET_KEY`、`OSS_INTERNAL_API_KEY`、`OSS_BUCKET`、
  `OSS_OBJECT_CACHE_MAX_AGE_SECONDS`。

Access JWT contract 被 User 和 Gateway 分别消费，因此分别配置 `USER_JWT_ISSUER` 与
`GATEWAY_JWT_ISSUER`。Refresh JWT 只由 User Worker 签发和验证，使用独立的
`USER_JWT_REFRESH_AUDIENCE`，并通过 Hub/Admin 两项 TTL 分别控制有效期。Cloudflare CLI、
Supabase migration、PostgreSQL 和 Compose 等平台或工具级变量不属于单个业务微服务，保持平台前缀。

生成器从 `wrangler.template.jsonc` 自动发现服务，并从包含 `CLOUDFLARE_ACCOUNT_ID` 的
`.env.<environment>` 文件自动发现环境（`.env.example` 除外）。`.env` 中以 `<SERVICE>_`
开头的非敏感变量会自动写入该 Worker 的 `vars`，所以新增环境或普通 Worker 变量不需要再
修改生成脚本。
`<SERVICE>_PORT` 专用于本地 Node 进程，不会写入 Wrangler。以下通用后缀声明 Cloudflare
资源，不会作为普通变量输出：

- `_HYPERDRIVE_ID`：生成 `<SERVICE>_DATABASE` Hyperdrive Binding；
- `_KV_NAMESPACE_ID`：生成 `<SERVICE>_CACHE` KV Namespace Binding（当前只有 Hub 使用，
  缓存成员显示名、组织访问与图版本）；
- `_SERVICE_BINDINGS`：逗号分隔目标服务，`*` 表示模板中的所有其他服务；
- `_REQUIRED_SECRETS`：仅用于值不保存在 `.env` 中的 Secret，例如文件形式的 JWT 私钥；
- `_WORKERS_DEV`、`_CUSTOM_DOMAIN`：控制公开入口。

从模板初始化本机文件：

```bash
cp .env.example .env.dev
cp .env.example .env.prod
```

复制后，将 `.env.prod` 的 `GATEWAY_WORKERS_DEV` 改为 `false`，并将 JWT issuer、audience、
key ID、Supabase Project、Hyperdrive ID 和 Cloudflare token 全部替换为 PROD 专用值。
使用 `openssl rand -hex 32` 为 DEV 和 PROD 分别生成 `OSS_INTERNAL_API_KEY` 与
`USER_CLI_TOKEN_HMAC_SECRET`，两套环境不能复用。

编辑任一环境文件后，可以人工重新生成配置：

```bash
make cf-config
```

`make deploy dev|prod` 会在部署前自动执行同一生成步骤。生成器同时读取模板、`.env.dev`
和 `.env.prod`，生成以下内容：

- User/Hub/AI Hyperdrive ID 与 Hub KV Namespace ID；
- Gateway 是否开放 `workers.dev` 及可选 Custom Domain；
- JWT issuer、Access/Refresh audience、key ID、Access/Hub Refresh/Admin Refresh TTL，以及 CLI
  verification URI 与各项 TTL；
- Gateway 超时、版本号、Service Binding 目标；
- User Worker 的数据库 schema 与 bcrypt cost。

日常部署是幂等的。命令会先用 Wrangler dry-run 构建每个 Worker，以构建产物和目标环境配置
计算 SHA-256，并与 Cloudflare 当前承载 100% 流量的 Worker Version tag 比较。指纹一致时会显示
`unchanged` 并跳过上传；代码、依赖或该环境配置发生变化时才创建新版本。指纹保存在 Cloudflare，
不依赖本机缓存，因此换机器后仍能正确判断。首次启用该机制时，旧版本没有指纹 tag，会正常部署
一次；需要忽略指纹强制重发时使用：

```bash
make deploy dev DEPLOY_FORCE=1
```

Source map 和 Wrangler 自动生成的带时间戳 README 不参与指纹；它们不改变 Worker 运行行为。
如果当前是多版本流量拆分，命令也不会判定为 unchanged，而会恢复为单版本完整部署。

`CLOUDFLARE_API_TOKEN`、Supabase migration URL 等敏感值不会写入 Wrangler。JWT 私钥通过
Cloudflare Secret 单独上传。生成脚本拒绝把名称包含 `PASSWORD`、`TOKEN`、`SECRET`、
`PRIVATE_KEY`、`API_KEY` 或 `DATABASE_URL` 的变量写入 `vars`。
生成器以 `.env.example` 为配置契约，其中声明的 `<SERVICE>_*API_KEY*` 必须在每个环境提供非空
值。名称包含 `PASSWORD`、`TOKEN`、`SECRET`、`PRIVATE_KEY`、`API_KEY` 或 `DATABASE_URL` 的其他
非空服务配置也会被自动识别为 Secret，生成结果只包含名称；空值不会覆盖 Cloudflare 中已有的
Secret。`<SERVICE>_REQUIRED_SECRETS` 只声明值来自文件等 `.env` 外部来源的 Secret。禁止直接
编辑生成后的 `wrangler.jsonc`，所有环境变更都必须回写对应 `.env` 后重新生成。

## 首次连接 DEV Supabase

### 1. 填写本机环境

在 Supabase Dashboard 的 Connect 面板复制 migration 连接串，使用 IPv4 可达、端口为
5432 的 **Session pooler**。将当前 Supabase Project 作为 DEV：

```dotenv
CLOUDFLARE_ACCOUNT_ID="Cloudflare account ID"
CLOUDFLARE_API_TOKEN="具备 Workers 部署权限的 token"
SUPABASE_MIGRATION_DATABASE_URL="postgresql://postgres.<project-ref>:...@<pooler-host>:5432/postgres?sslmode=require"
```

Prod 不允许复用 DEV Project、密码或 Cloudflare token。

### 2. 执行数据库 migration

使用环境对应的 `SUPABASE_MIGRATION_DATABASE_URL` 执行尚未应用的 migration：

```bash
make db-migrate user dev
make db-migrate hub dev
make db-migrate ai dev   # AI Worker 已废弃，但迁移链仍保留
```

迁移由固定版本的 `golang-migrate` 执行。每个文件夹分别使用
`public.schema_migrations_<folder>` 记录版本和 dirty 状态，因此 User、Hub 与 AI 可以拥有独立
版本序列。

### 3. 人工创建 Hyperdrive

Hyperdrive 只能由操作者在 Cloudflare Dashboard 中人工创建，仓库不提供创建命令。进入
**Hyperdrive → Create configuration**，分别创建：

- `back-wayline-user-db-dev`：连接 User 数据库；
- `back-wayline-hub-db-dev`：连接 Hub 数据库；
- `back-wayline-ai-db-dev`：连接 AI 数据库（AI Worker 已废弃但仍保留部署与迁移链路，
  `.env.example` 声明了 `AI_HYPERDRIVE_ID`）。

两项配置都必须使用 Supabase **Direct connection** URL，不要使用 Session/Transaction
pooler，也不要在 Hyperdrive 前再叠加 Supavisor。关闭 Query caching，因为身份、权限和
写后读必须看到最新数据。DEV 初次联通可以暂时使用数据库所有者；正式部署前，应为 User
和 Hub 创建只访问各自 schema 的登录角色。

创建完成后，将 Cloudflare Dashboard 显示的两个 `id` 分别写入 `.env.dev`：

- `USER_HYPERDRIVE_ID`；
- `HUB_HYPERDRIVE_ID`。

Hub 还需要一个 KV Namespace 承载 `HUB_CACHE` Binding（成员资料目录、组织访问与图版本缓存），
在 **Workers & Pages → KV** 人工创建后把 namespace ID 写入 `HUB_KV_NAMESPACE_ID`。
`.env.example` 里的全零值只是占位符，部署 Hub 前必须替换为真实 namespace ID，与 Hyperdrive ID
一样不能沿用。

Prod 按相同方式人工创建 `back-wayline-user-db-prod` 和 `back-wayline-hub-db-prod`，并将 ID
写入 `.env.prod`。DEV 和 PROD 不得共用 Hyperdrive 配置或数据库凭证。

随后生成本地 Wrangler 配置：

```bash
make cf-config
```

### 4. 创建并上传 JWT 私钥

DEV 和 PROD 必须使用不同密钥：

```bash
make cloud-key WAYLINE_CLOUD_ENV=dev
```

私钥只上传到对应 User Worker 的 `USER_JWT_PRIVATE_KEY_PEM` Secret。CLI code/token 的 HMAC
密钥通过同一套 secret 流程上传为 `USER_CLI_TOKEN_HMAC_SECRET`，不能复用 JWT 私钥或
`OSS_INTERNAL_API_KEY`。Gateway 通过 User Worker 的 JWKS 接口获得公钥。私钥文件权限为 `0600`，位于
`secrets/jwt_private_key.<environment>.pem`，不得提交。

#### 首次部署 User Worker

Wrangler 会在部署前校验 `secrets.required`，但 `wrangler secret put` 只能操作已经存在的
Worker。因此首次部署不能先运行 `make cloud-secret`，必须将 `--secrets-file` 传给
`wrangler deploy`，把代码和 Secret 一起上传。下面的命令使用 Node 创建权限为 `0600` 的
临时 JSON，完成部署后无论成功或失败都会删除它：

```bash
WAYLINE_CLOUD_ENV=dev node --input-type=module <<'NODE'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { parseEnv } from "node:util";

const environment = process.env.WAYLINE_CLOUD_ENV;
if (environment !== "dev" && environment !== "prod") {
  throw new Error("WAYLINE_CLOUD_ENV must be dev or prod");
}

const temporaryDirectory = mkdtempSync(join(tmpdir(), "wayline-secrets-"));
const secretsFile = join(temporaryDirectory, "secrets.json");
const environmentValues = parseEnv(readFileSync(`.env.${environment}`, "utf8"));
const ossInternalApiKey = environmentValues.OSS_INTERNAL_API_KEY?.trim();
const cliTokenHmacSecret = environmentValues.USER_CLI_TOKEN_HMAC_SECRET?.trim();
if (!ossInternalApiKey) throw new Error(`.env.${environment}: OSS_INTERNAL_API_KEY is required`);
if (!cliTokenHmacSecret) {
  throw new Error(`.env.${environment}: USER_CLI_TOKEN_HMAC_SECRET is required`);
}
let status = 1;

try {
  writeFileSync(
    secretsFile,
    JSON.stringify({
      USER_JWT_PRIVATE_KEY_PEM: readFileSync(
        `secrets/jwt_private_key.${environment}.pem`,
        "utf8",
      ),
      USER_CLI_TOKEN_HMAC_SECRET: cliTokenHmacSecret,
      USER_OSS_API_KEY: ossInternalApiKey,
    }),
    { mode: 0o600 },
  );

  const result = spawnSync(
    "pnpm",
    [
      "exec",
      "wrangler",
      "deploy",
      "--config",
      "apps/user-worker/wrangler.jsonc",
      "--env",
      environment,
      "--secrets-file",
      secretsFile,
    ],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  status = result.status ?? 1;
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}

process.exitCode = status;
NODE
```

首次部署成功后，日常部署会保留现有 Secret。需要更新已经存在的 Worker Secret 时使用：

```bash
make cloud-secret WAYLINE_CLOUD_ENV=dev
```

Hub Worker 首次部署同样需要随代码上传 OSS 内部密钥：

```bash
node --import tsx scripts/deploy-worker-with-env-secrets.ts \
  hub dev HUB_OSS_API_KEY=OSS_INTERNAL_API_KEY
```

脚本的 `目标名称=来源名称` 语法允许 Hub 以自身前缀消费 `.env.dev` 中唯一的
`OSS_INTERNAL_API_KEY` 来源值。

Cloudflare 的 `--secrets-file` 说明见 [Workers Secrets 文档](https://developers.cloudflare.com/workers/configuration/secrets/#upload-secrets-alongside-code)。

### 5. 创建 Supabase Storage

人工创建 Private Bucket，并配置 OSS Worker Secret。完整步骤见
[Supabase 对象存储](./OSS.md)。首次部署 OSS Worker：

```bash
node --import tsx scripts/deploy-worker-with-env-secrets.ts \
  oss dev OSS_SUPABASE_SECRET_KEY OSS_INTERNAL_API_KEY
```

### 6. 启用组织邀请邮件（可选）

Hub 通过 Resend 投递邀请邮件，三项配置必须成套出现，缺一即视为未启用，邀请退回「只返回链接」
的分发方式，`delivery_status` 停留在 `queued`：

```dotenv
RESEND_API_KEY="re_..."
HUB_RESEND_FROM_EMAIL="Wayline <invites@example.com>"
HUB_INVITE_BASE_URL="https://app.example.com"
```

`HUB_RESEND_FROM_EMAIL` 与 `HUB_INVITE_BASE_URL` 是普通 vars（`HUB_*` 前缀会自动进入
`vars`），`RESEND_API_KEY` 是敏感值。生成器会把名称含 `API_KEY` 的非空服务配置识别为 Secret，
但 `RESEND_API_KEY` 不带 `HUB_` 前缀，因此启用时还需把它追加进 `HUB_REQUIRED_SECRETS`：

```dotenv
HUB_REQUIRED_SECRETS="HUB_OSS_API_KEY,HUB_RESEND_API_KEY"
```

再随代码上传一次：

```bash
node --import tsx scripts/deploy-worker-with-env-secrets.ts \
  hub dev HUB_RESEND_API_KEY=RESEND_API_KEY
```

`HUB_INVITE_BASE_URL` 是前端来源，Hub 用它拼出 `{origin}/invite?token=...`，不会从 API 流量
推断。发信地址必须使用你在 Resend 已验证的域名；沙箱地址 `onboarding@resend.dev` 只接受
注册到本人账号的收件人。Docker 侧的同类配置见 [Docker Compose 部署](./DOCKER.md)。

### 7. 部署

部署顺序固定为 User、Hub、AI、OSS、Gateway：

```bash
make deploy dev
```

首次部署时，先按上一节使用 `--secrets-file` 创建 User Worker，再使用 OSS 首次部署脚本创建
OSS Worker，最后执行 `make deploy dev` 完成全量部署。后续直接运行 `make deploy dev` 即可。

DEV Gateway 开启 `workers.dev`，首次部署后可直接使用 Wrangler 输出的 URL 测试。User、
Hub、AI、OSS 均关闭 `workers.dev` 和预览 URL。`GATEWAY_WORKERS_DEV` 在 `.env.example` 中默认
为 `true`，因此 PROD 必须手工在 `.env.prod` 中改为 `false` 并重新生成配置，接入正式 Custom
Domain 后再发布。本机若还没有编辑过的 `.env.prod`，生成出的 prod 段会沿用示例值，看起来与
文档约定不一致，属于预期现象：

```bash
make db-migrate user prod
make db-migrate hub prod
make cloud-key WAYLINE_CLOUD_ENV=prod
# 将上一节首次部署命令中的 WAYLINE_CLOUD_ENV 改为 prod 后执行
make deploy prod
```

发布 Prod 前必须完成：独立 Supabase Project、独立 Hyperdrive ID、独立 JWT 私钥、正式
域名，以及可回滚的数据库 migration 流程。

## Gateway CORS

Gateway 对所有 Origin 开放 CORS，并返回 `Access-Control-Allow-Origin: *`。预检请求在身份
解析和 Service Binding 转发前直接完成；请求声明的 Header 会回显到
`Access-Control-Allow-Headers`，响应向浏览器暴露 `X-Request-ID`。当前前端使用 Bearer Token
而非跨域 Cookie，因此 Gateway 不启用 `Access-Control-Allow-Credentials`。
