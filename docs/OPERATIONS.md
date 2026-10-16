# 运行绑定与后续接入

本文只记录交接契约。当前实现阶段没有登录、部署、创建资源、执行远端 migration，
也没有连接真实 Cloudflare/Supabase。

## Worker bindings

| Worker  | Binding / Secret      | 用途                                           |
| ------- | --------------------- | ---------------------------------------------- |
| Gateway | `USER_SERVICE`        | User Worker Service Binding，亦用于读取 JWKS   |
| Gateway | `HUB_SERVICE`         | Hub Worker Service Binding                     |
| Gateway | `AI_SERVICE`          | AI Worker Service Binding                      |
| User    | `DATABASE`            | 指向 PostgreSQL/Supabase 的 Hyperdrive binding |
| User    | `JWT_PRIVATE_KEY_PEM` | RS256 PKCS#8 私钥 Secret，不得提交             |
| Hub     | `DATABASE`            | 指向 PostgreSQL/Supabase 的 Hyperdrive binding |

仓库中的 Hyperdrive ID 为 `00000000000000000000000000000000`，仅用于离线构建。
获得明确授权进入接入阶段后，才应替换为真实 binding 并写入 Secret。

## 普通配置

Gateway：`VERSION`、`JWT_ISSUER`、`JWT_AUDIENCE`、
`JWKS_FETCH_TIMEOUT_MS`、`UPSTREAM_TIMEOUT_MS`。

User：`DATABASE_SCHEMA`、`JWT_KEY_ID`、`JWT_ISSUER`、`JWT_AUDIENCE`、
`JWT_ACCESS_TTL_SECONDS`、`BCRYPT_COST`。

## 数据迁移

- User：`migrations/user/*.sql`
- Hub：`migrations/hub/*.sql`

迁移按服务 schema 分开管理，不建立跨服务数据库外键。当前仓库没有自动执行 migration
的脚本，避免构建或测试误触外部数据库。

Repository 使用 Drizzle ORM 执行类型安全查询；Drizzle table schema 不生成或执行 DDL。
数据库结构仍以这里的 SQL migration 为唯一来源。

Docker Compose 是例外：PostgreSQL 官方镜像只在创建全新的本地数据卷时，通过
`docker-entrypoint-initdb.d` 执行这两个初始 migration。它不会访问任何外部数据库，也不
替代后续正式环境的版本化迁移流程。

## 管理员初始化

`apps/user-worker/scripts/create-admin.ts` 保留旧服务的管理员初始化能力。它要求：

- `WAYLINE_USER_DATABASE_URL`
- `WAYLINE_USER_BOOTSTRAP_ADMIN_USERNAME`
- `WAYLINE_USER_BOOTSTRAP_ADMIN_EMAIL`
- `WAYLINE_USER_BOOTSTRAP_ADMIN_PASSWORD`
- `WAYLINE_ALLOW_DATABASE_WRITE=I_UNDERSTAND_THIS_WRITES_TO_THE_DATABASE`

可选配置为 `WAYLINE_USER_DATABASE_SCHEMA` 和 `WAYLINE_USER_BCRYPT_COST`。没有显式确认时，
工具会在建立数据库连接前退出。本实现阶段未运行该工具。
