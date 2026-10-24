# User Worker 软件设计说明

> 状态：MVP U25 已完成
>
> 版本：0.25
>
> 最后更新：2026-10-25
>
> 需求来源：[Wayline 工作台 PRD](../prd/prd.md)

## 1. 目标

User Worker 是 Wayline 的身份与凭据服务。第一版 MVP 只提供其他后端服务所需的最小身份基础设施：

- Hub User 使用邮箱和密码注册、登录并读取本人基础资料；
- Hub User 使用 Google Identity Services 或 GitHub OAuth 登录；
- Hub User 读取本人资料并自助更新昵称；
- Hub User 维护 WhatsApp、Telegram、国际电话号码等可扩展联系方式；
- Hub User 通过 User Worker 上传头像，并将已上传对象的 path 设置为头像 URI；
- Admin User 使用内部创建的账号登录；
- 已认证的 active Admin User 可以创建、分页查看、编辑、禁用、启用和软删除 Admin User；
- Hub User 与 Admin User 都可以注销并撤销当前 Refresh JWT；
- Admin User 可以分页、搜索、查看、编辑、禁用、启用和软删除 Hub User；
- Hub User 与 Admin User 使用独立凭据存储和明确的 Actor Type；
- 签发短期 Access JWT 和长期 Refresh JWT，并通过 JWKS 向 Gateway 发布公钥；
- 提供存活与数据库就绪检查；
- 同时支持 Cloudflare Worker 和 Docker 两种运行时。

## 2. 非目标

第一版不实现：

- Admin User 公开注册或匿名创建；
- Developer Profile；
- Organization、Membership 或任何 Hub 业务数据；
- 管理后台或其他前端页面；
- 服务端登录 Session、会话列表、Access JWT 主动撤销、全设备注销和密码找回；
- Hub User 自助修改邮箱、密码修改和邮箱验证；
- 对外直接暴露 User Worker。

Developer Profile 属于 Hub 上下文，与 Admin User、Hub User 均不关联。

## 3. 上下文与边界

### 3.1 数据所有权

User Worker 独占 `user` PostgreSQL Schema。其他服务不得直接读取或写入这些表。

User Worker 拥有：

- Hub User 身份、凭据和状态；
- Admin User 身份、凭据和状态；
- Google 与 GitHub 外部身份绑定；
- 最近登录时间和 IP；
- 头像 OSS object path；
- JWT 私钥使用和 JWKS 发布。

User Worker 不拥有 Developer Profile 或组织角色。

### 3.2 调用关系

- 公网请求必须先经过 Gateway；
- Gateway 从 User Worker 的私有 Service Binding 获取 JWKS；
- Gateway 验证 JWT 后删除原始 `Authorization`，向下游注入 `X-User-ID` 或 `X-Admin-ID`；
- User Worker 的 `/api/v1/user/me` 只接受 Gateway 注入的 `X-User-ID`；
- User Worker 不根据请求体、邮箱或 Developer Profile 推导调用者身份。

## 4. 领域模型

### 4.1 Hub User

客户方登录身份，字段包括：

- `id: UUID`
- `username: string`
- `email: string`
- `avatarUri: string | null`（OSS object path，不是 URL）
- `contactInfo: Record<string, string>`（JSONB 联系方式）
- `passwordHash: string | null`
- `status: active | disabled`
- `isDeleted: boolean`
- `lastLoginAt: timestamptz | null`
- `lastLoginIp: inet | null`
- `createdAt: timestamptz`
- `updatedAt: timestamptz`

`User` 类型直接从 domain 内 Drizzle table 的 `$inferSelect` 推导，避免领域模型与持久化数据契约重复声明。邮箱在 Hub User 集合内忽略大小写唯一。`passwordHash` 对 OAuth-only 账号为空；通过邮箱密码注册的账号必须写入密码哈希。

API 不直接序列化 `User`。`UserResponse` 只公开 `id`、`username`、`email`、
`avatar_uri` 和 `contact_info`，不得返回 `passwordHash`、`isDeleted`、登录信息或内部时间字段。
`avatar_uri` 只保存并返回 OSS object path，不保存 Supabase URL、签名 URL 或 Gateway URL。

所有头像对象共用 `avatar` OSS business code，对象路径固定为
`avatar/<原图内容 MD5>.jpg`。重复上传同一原图会覆盖同一路径并保持幂等，不再按用户 ID
创建目录，也不会添加 `_preview` 后缀。头像上传仅接受 MIME 与文件魔数一致的 JPEG、PNG 或
WebP，最大 10 MiB；OSS 将图片压缩为最长边不超过 512px、质量 82 的白底 JPEG。

### 4.2 Admin User

Wayline 内部运营身份，字段与 Hub User 结构相同，但存储在独立表中：

- 不提供公开注册接口；
- 首个账号通过受保护的初始化命令创建，后续账号可由 active Admin User 通过内部 API 创建；
- 邮箱只在 Admin User 集合内忽略大小写唯一；
- 与同邮箱的 Hub User 仍是两个完全独立的身份。

### 4.3 Actor Type

JWT 中的 `actor_type` 只有：

- `user`：Hub User；
- `admin`：Admin User。

Actor Type 是身份种类，不是 Organization Role。
代码统一使用 `@wayline/common/identity` 的 `ActorType.HubUser` 与 `ActorType.AdminUser`，不得以
裸字符串表达身份种类。

## 5. API 契约

除 JWKS 外，成功响应统一为：

```json
{
  "code": 0,
  "message": "ok",
  "data": {}
}
```

错误响应统一为：

```json
{
  "code": 410001,
  "message": "invalid request"
}
```

### 5.1 业务 API

| 方法     | 路径                                              | 调用方             | 说明                                                              |
| -------- | ------------------------------------------------- | ------------------ | ----------------------------------------------------------------- |
| `POST`   | `/api/v1/user/register`                           | 匿名               | 注册 Hub User 并返回两种 JWT                                      |
| `POST`   | `/api/v1/user/login`                              | 匿名               | Hub User 登录并返回两种 JWT                                       |
| `POST`   | `/api/v1/user/oauth/google`                       | 匿名               | Google ID Token 登录                                              |
| `POST`   | `/api/v1/user/oauth/github`                       | 匿名               | GitHub 授权码与 PKCE 登录                                         |
| `POST`   | `/api/v1/user/token/refresh`                      | 匿名               | 使用 Hub Refresh JWT 换取 Access                                  |
| `POST`   | `/api/v1/user/logout`                             | Hub User           | 撤销本人提交的 Hub Refresh JWT                                    |
| `GET`    | `/api/v1/user/me`                                 | Hub User           | 根据可信 `X-User-ID` 返回本人资料                                 |
| `PATCH`  | `/api/v1/user/me`                                 | Hub User           | 更新本人昵称                                                      |
| `POST`   | `/api/v1/user/contact`                            | Hub User           | 完整替换本人的联系方式 JSON                                       |
| `POST`   | `/api/v1/user/avatar`                             | Hub User           | 上传头像图片，返回 OSS object path                                |
| `PATCH`  | `/api/v1/user/avatar`                             | Hub User           | 验证并保存头像 OSS object path                                    |
| `POST`   | `/api/v1/admin/login`                             | 匿名               | Admin User 登录并返回两种 JWT                                     |
| `POST`   | `/api/v1/admin/token/refresh`                     | 匿名               | 使用 Admin Refresh JWT 换取 Access                                |
| `POST`   | `/api/v1/admin/logout`                            | Admin User         | 撤销当前 Admin Refresh JWT                                        |
| `POST`   | `/api/v1/admin/users`                             | Admin User         | 创建新的 Admin User                                               |
| `GET`    | `/api/v1/admin/users`                             | Admin User         | 分页和状态筛选 Admin User                                         |
| `GET`    | `/api/v1/admin/users/{id}`                        | Admin User         | 获取 Admin User 详情                                              |
| `PATCH`  | `/api/v1/admin/users/{id}`                        | Admin User         | 编辑资料、禁用或启用 Admin User                                   |
| `DELETE` | `/api/v1/admin/users/{id}`                        | Admin User         | 软删除 Admin User                                                 |
| `GET`    | `/api/v1/admin/hub-users`                         | Admin User         | 分页、状态筛选和搜索 Hub User                                     |
| `GET`    | `/api/v1/admin/hub-users/{id}`                    | Admin User         | 获取 Hub User 详情                                                |
| `PATCH`  | `/api/v1/admin/hub-users/{id}`                    | Admin User         | 编辑资料、禁用或启用 Hub User                                     |
| `DELETE` | `/api/v1/admin/hub-users/{id}`                    | Admin User         | 软删除 Hub User                                                   |
| `GET`    | `/.well-known/jwks.json`                          | Gateway            | 发布 JWT 验签公钥                                                 |
| `POST`   | `/api/v1/user/cli/device-authorizations`          | CLI（匿名）        | 创建设备授权请求，返回 user_code、device_code 与 verification URI |
| `POST`   | `/api/v1/user/cli/device-authorizations/inspect`  | Hub User（浏览器） | 按 `user_code` 查看待确认的授权请求                               |
| `POST`   | `/api/v1/user/cli/device-authorizations/decision` | Hub User（浏览器） | 批准或拒绝该授权请求                                              |
| `POST`   | `/api/v1/user/cli/token`                          | CLI（匿名）        | 用 `device_code` 换取 CLI Token，或用 `refresh_token` 原子轮换    |
| `GET`    | `/api/v1/user/cli/session`                        | CLI                | 读取当前 CLI Session                                              |
| `DELETE` | `/api/v1/user/cli/session`                        | CLI                | 撤销当前 CLI Session                                              |

CLI 设备授权链路的完整设计见 [CLI 设备授权与会话](./sdd-agent-cli-auth.md)；`/cli/activate`
激活页由前端仓库实现，User Worker 只提供 `inspect`/`decision` 接口。Gateway 只对
`azp=wayline-cli` 的 CLI Access JWT 放行额外的 method/path 白名单。

明确不提供 `/api/v1/admin/register`。

管理员目录与创建接口只接受 Gateway 注入的可信 `X-Admin-ID`。调用者必须存在且状态为 active；Hub User、匿名调用者和 disabled Admin User 均无权管理管理员账号。

### 5.2 内部服务接口

| 方法   | 路径                                | 调用方       | 说明                                          |
| ------ | ----------------------------------- | ------------ | --------------------------------------------- |
| `POST` | `/api/v1/internal/hub-users/lookup` | 其他后端服务 | 批量把 Hub User id 换成用户名与头像，不含邮箱 |

请求体 `{ "ids": [<1..100 个 UUID>] }`，成功响应 `data.items` 为 `{ id, username, avatar_uri }`，未知或已软删除
的 id 直接省略。

**信任模型**：这条路由不做身份鉴权，只检查请求头 `X-Tenant-ID` 是否存在，缺失即 `401 / 410005`。它对外不可达
依赖两条前提：Gateway 在转发前无条件删除客户端提交的 `X-Tenant-ID`（且从不注入该头），以及用户服务本身不直接
暴露公网。任何会改动 Gateway 可信头处理、或把某个服务直接挂到公网的变更，都必须把这条路由升级为共享密钥校验。

### 5.3 运维 API

| 方法  | 路径             | 说明                   |
| ----- | ---------------- | ---------------------- |
| `GET` | `/healthz`       | 进程存活，不访问数据库 |
| `GET` | `/readyz`        | 检查数据库连接         |
| `GET` | `/api/v1/health` | 服务状态兼容接口       |

### 5.4 错误码

| 错误码   | HTTP    | 含义                       |
| -------- | ------- | -------------------------- |
| `410001` | 400     | 请求格式或字段不合法       |
| `410002` | 409     | 对应身份集合内邮箱已存在   |
| `410003` | 401     | 邮箱或密码错误             |
| `410004` | 403     | 用户已禁用                 |
| `410005` | 401     | 缺少或无法识别可信身份     |
| `410006` | 403     | 身份类型错误或身份头冲突   |
| `410007` | 400     | 头像对象不存在             |
| `410008` | 503     | 头像存储暂时不可用         |
| `410009` | 401     | Refresh JWT 无效           |
| `410010` | 401     | OAuth 凭据无效             |
| `410011` | 503     | OAuth 提供商不可用         |
| `410012` | 403     | OAuth 身份没有已验证邮箱   |
| `410013` | 404     | Hub User 不存在            |
| `410014` | 404     | Admin User 不存在          |
| `500000` | 500/503 | 未处理服务错误或依赖不可用 |

登录失败不区分邮箱不存在与密码错误，避免泄露账号存在性。

## 6. 认证流程

### 6.1 注册

1. 校验并规范化用户名、邮箱和密码；
2. 使用 bcrypt 生成密码哈希；
3. 创建 active Hub User；
4. 记录登录时间和有效来源 IP；
5. 签发 `actor_type=user` 的 Access JWT 和 Refresh JWT；
6. 返回两种令牌、各自有效期和基础用户资料。

### 6.2 登录

1. 按调用端点选择 Hub User 或 Admin User 存储；
2. 使用规范化邮箱查找身份；
3. 验证密码，并在失败时统一返回 `410003`；
4. 拒绝 disabled 身份；
5. 记录登录时间和有效来源 IP；
6. 签发与身份集合一致的 Access JWT 和 Refresh JWT。

### 6.3 创建 Admin User

1. 通过 `@wayline/common/identity` 解析可信身份头，并要求 Actor Type 为 Admin User；
2. 在 Admin User 存储中按 ID 查找调用者；
3. 身份缺失、ID 畸形或账号不存在时返回 `410005`，身份类型错误或双身份头返回 `410006`；
4. 调用者为 disabled 时返回 `410004`；
5. 校验并规范化新管理员的用户名、邮箱和密码；
6. 使用 bcrypt 生成密码哈希并创建 active Admin User；
7. 返回新管理员基础资料，不为新管理员自动签发令牌。

### 6.4 外部身份登录

- Google 接口接收 GIS `credential`，校验 Google 公钥签名、issuer、audience、有效期和已验证邮箱；
- GitHub 接口接收临时授权码和 PKCE verifier，由后端使用 Client Secret 换取临时 access token，
  再读取数字用户 ID 与 `user:email` scope 下的已验证邮箱；
- Google 使用稳定的 `sub`，GitHub 使用稳定的数字 `id` 作为 `provider_subject`，不得使用邮箱或
  用户名作为提供商身份键；
- 首次外部登录创建无密码 Hub User；已有相同已验证邮箱时绑定到现有 Hub User；
- 身份解析与创建在数据库事务中完成，并用事务级 advisory lock 避免同一邮箱或提供商主体的并发
  登录创建重复记录；
- 外部 access token、ID Token 与授权码均不写入数据库或日志；登录成功后仍只签发 Wayline JWT。

### 6.5 JWT

- 算法：RS256；
- Header：`alg`、`kid`；
- Claims：`sub`、`actor_type`、`token_use`、`iss`、`aud`、`jti`、`iat`、`exp`；CLI Access JWT
  额外携带 `azp`（client id）与 `sid`（CLI Session id），浏览器签发的 Access JWT 不含这两项；
- 私钥只从运行时 Secret 或只读 Secret 文件加载；
- JWKS 只发布 RSA 公钥参数，不返回私钥信息。

Access JWT 与 Refresh JWT 使用不同 audience。Gateway 只接受 `token_use=access` 的 Access
JWT。账号禁用不会立即撤销已经签发的短期 Access JWT，依赖访问令牌过期。

#### 6.5.1 试点阶段 Refresh JWT

U18 使用长期 Refresh JWT 补充短期 Access JWT，不引入服务端 Session 表：

- Access JWT 继续由 Gateway 离线验证，用于普通业务请求；
- Refresh JWT 只允许发送到 User Worker 的刷新或注销端点，用于换取新的 Access JWT 或撤销当前令牌；
- Refresh JWT 必须包含 `sub`、`actor_type`、`iss`、`aud`、`iat`、`exp`、`jti` 和
  `token_use=refresh`；
- Refresh JWT 使用独立 audience，Gateway 的 Access JWT 验证器不得接受该 audience；
- Hub User 与 Admin User 使用不同的刷新路由，但共享刷新 Service；路由必须校验预期的
  Actor Type；
- 刷新时必须重新查询对应身份，拒绝不存在、已软删除或 disabled 的身份；
- 刷新时查询 `refresh_token_revocation`，拒绝已由 Hub User 或 Admin User 注销接口撤销的 `jti`；
- 试点阶段不做 Refresh Token 轮换。刷新接口只签发新的 Access JWT，Refresh JWT 本身使用至
  到期，避免制造“返回了新 Token 就已使旧 Token 失效”的错误安全预期；
- Refresh JWT 到期后必须重新登录。建议 Hub User 有效期为 30 天，Admin User 有效期为 7 天；
- 当前通用 API 在登录响应中返回 Refresh JWT，并在刷新请求 JSON 中接收它；非浏览器客户端应
  使用操作系统安全存储；浏览器客户端接入正式环境前应改用 `Secure`、`HttpOnly`、`SameSite`
  Cookie，Access JWT 只保存在内存，不得把 Refresh JWT 写入 `localStorage`；
- Refresh JWT 原文不得写入数据库、日志或可观测性属性；撤销表只保存 JWT `jti`、主体和过期时间。

此方案有明确的试点期限制：当前支持 Hub User 和 Admin User 注销时撤销单个 Refresh JWT，不提供轮换、
重放检测、会话列表或全设备注销。禁用或软删除身份后，User Worker 会拒绝后续刷新，但已经签发的
Access JWT 仍然有效至到期；Gateway 保持离线验签，不逐请求查询撤销表。

#### 6.5.2 正式阶段 Session 演进方案

试点验证完成且出现主动撤销、多设备管理、退出所有设备或重放检测需求时，将 Refresh JWT 演进为
不透明随机 Refresh Token，并新增服务端 `auth_session` 聚合。普通业务请求仍只验证 Access JWT，
只有登录、刷新和撤销操作访问 Session 存储。

`auth_session` 至少包含：

- `id`、`actor_type`、`actor_id`；
- 当前 Refresh Token 的安全哈希，不存储原始 Token；
- `status`、绝对过期时间、空闲过期时间和最后使用时间；
- `revoked_at`、`revoke_reason`、审计时间字段和 `is_deleted`。

每次刷新应在 PostgreSQL transaction 中锁定 Session、校验 Token、轮换 Token 并更新状态；检测
到已使用 Token 重放时吊销对应 Session。该方案作为正式阶段设计记录，U18 不创建 Session 表，
也不提前引入相关 Repository 或基础设施代码。

### 6.6 头像上传与设置

1. Hub User 调用 `POST /api/v1/user/avatar`，以 multipart `file` 上传图片；
2. User Worker 校验 10 MiB 大小上限、JPEG/PNG/WebP MIME 和文件魔数；
3. User Worker 生成用户隔离的 business code，通过 `@wayline/common/oss-client` 和私有 Service Binding 调用 OSS Worker；
4. OSS 把图片压缩成最长边不超过 512px、质量 82 的白底 JPEG，并上传至 Supabase Storage；
5. 上传接口返回 `avatar_uri`，但不修改用户表；客户端再调用 `PATCH /api/v1/user/avatar` 提交该 URI；
6. User Worker 验证 path 属于当前 Hub User，并向 OSS 查询对象存在性；
7. 验证通过后只把 OSS object path 写入 `avatar_uri`，所有 URL 和 token 均不持久化。

### 6.7 联系方式

- `POST /api/v1/user/contact` 使用完整替换语义，不执行字段级合并；
- 请求体为 `{ "contact_info": { ... } }`，提交空对象表示清空全部联系方式；
- 渠道名使用小写字母开头的 slug，最多 20 个渠道，每个值最多 256 字符；
- `phone` 必须使用以 `+` 开头的 E.164 国际号码；WhatsApp、Telegram、WeChat 等其他渠道按字符串保存；
- PostgreSQL 使用 JSONB 保存复合结构，并通过数据库约束保证顶层始终为 JSON object；
- 只有 active Hub User 可以更新本人联系方式，Admin User 没有代替客户更新的接口。

## 7. 持久化设计

SQL migration 是数据库结构的唯一事实来源，Drizzle Schema 只负责运行时类型映射。
`make db-migrate <folder> <docker|dev|prod>` 使用 `golang-migrate` 按指定服务文件夹的版本
顺序执行 migration，并在 `public.schema_migrations_<folder>` 中记录版本和 dirty 状态；
已执行 migration 不允许原地修改。

| 表                              | 用途                                     |
| ------------------------------- | ---------------------------------------- |
| `user.hub_user`                 | Hub User 身份和凭据                      |
| `user.admin_user`               | Admin User 身份和凭据                    |
| `user.hub_user_identity`        | Google/GitHub 外部身份与 Hub User 的绑定 |
| `user.refresh_token_revocation` | 已撤销 Hub/Admin Refresh JWT 的 `jti`    |
| `user.cli_device_authorization` | CLI 设备授权请求：code、状态、过期时间   |
| `user.cli_session`              | 已批准的 CLI 会话、Refresh 链与撤销状态  |

约束：

- 两类用户各自维护大小写不敏感的邮箱唯一索引；
- 用户状态限制为 `active` 或 `disabled`；
- 外部身份的 `(provider, provider_subject)` 全局唯一；
- 一个 Hub User 对同一 provider 最多绑定一次；
- 所有业务表包含 `is_deleted`；普通查询只读取未删除记录，删除操作统一更新该字段；
- 邮箱和外部身份唯一约束只作用于未删除记录，允许软删除后重新注册或绑定；
- User Schema 不与 Hub Schema 建立外键。
- `avatar_uri` 只持久化 OSS object path，最大 1024 字符；临时上传 URL 不进入数据库。
- `contact_info` 使用非空 JSONB，默认 `{}`，数据库拒绝数组、字符串等非 object 顶层值。

## 8. 代码结构

遵循仓库 DDD 分层约定：

```text
apps/user-worker/
├── scripts/create-admin.ts
└── src/
    ├── module/health/
    ├── module/cli-auth/
    ├── module/user/
    │   ├── app/
    │   ├── controller/
    │   ├── domain/
    │   ├── infra/
    │   └── service/
    └── platform/
        ├── bootstrap/
        └── database/
```

- domain 维护 Entity 与 Drizzle table 数据契约，不依赖 Hono、`pg`、bcrypt 或 jose；
- app 使用框架无关的 Zod Schema 维护请求/响应契约，并从 Schema 推导 DTO 类型；
- controller 负责将 app Schema 绑定到 HTTP/OpenAPI route；
- service 负责注册、登录和状态规则；
- infra 引用 domain 数据契约，负责 PostgreSQL Repository、bcrypt 和 RS256 adapter；
- platform 负责 Cloudflare/Docker 运行时装配。

## 9. 配置

| 配置                                                     | 类型             | 说明                                       |
| -------------------------------------------------------- | ---------------- | ------------------------------------------ |
| `USER_DATABASE` / `USER_DATABASE_URL`                    | Binding / URL    | Cloudflare Hyperdrive 或 Docker PostgreSQL |
| `USER_DATABASE_SCHEMA`                                   | string           | 默认 `user`                                |
| `USER_JWT_PRIVATE_KEY_PEM` / `USER_JWT_PRIVATE_KEY_FILE` | secret           | PKCS#8 RSA 私钥                            |
| `USER_JWT_KEY_ID`                                        | string           | JWKS key ID                                |
| `USER_JWT_ISSUER`                                        | string           | JWT issuer                                 |
| `USER_JWT_AUDIENCE`                                      | string           | JWT audience                               |
| `USER_JWT_ACCESS_TTL_SECONDS`                            | positive integer | 访问令牌有效期                             |
| `USER_CLI_ACCESS_TTL_SECONDS`                            | positive integer | CLI Access JWT 有效期，默认 600 秒         |
| `USER_CLI_TOKEN_HMAC_SECRET`                             | secret           | device/refresh/user code 的 HMAC 密钥      |
| `USER_CLI_VERIFICATION_URI`                              | URL              | 浏览器设备授权页面                         |
| `USER_CLI_DEVICE_TTL_SECONDS`                            | positive integer | device code 有效期，默认 600 秒            |
| `USER_CLI_POLL_INTERVAL_SECONDS`                         | positive integer | device code 最小轮询间隔，默认 5 秒        |
| `USER_CLI_SESSION_ABSOLUTE_TTL_SECONDS`                  | positive integer | CLI Session 绝对有效期，默认 30 天         |
| `USER_CLI_SESSION_IDLE_TTL_SECONDS`                      | positive integer | CLI Session 空闲有效期，默认 7 天          |
| `USER_JWT_REFRESH_AUDIENCE`                              | string           | Refresh JWT audience                       |
| `USER_JWT_HUB_REFRESH_TTL_SECONDS`                       | positive integer | Hub User Refresh JWT 有效期                |
| `USER_JWT_ADMIN_REFRESH_TTL_SECONDS`                     | positive integer | Admin User Refresh JWT 有效期              |
| `USER_BCRYPT_COST`                                       | positive integer | bcrypt cost                                |
| `USER_GOOGLE_CLIENT_ID`                                  | string           | Google Web OAuth Client ID                 |
| `USER_GITHUB_CLIENT_ID`                                  | string           | GitHub OAuth App Client ID                 |
| `USER_GITHUB_CLIENT_SECRET`                              | secret           | GitHub OAuth App Client Secret             |
| `USER_GITHUB_REDIRECT_URI`                               | URL              | GitHub OAuth callback URI                  |
| `USER_OSS_SERVICE` / `USER_OSS_SERVICE_URL`              | Binding / URL    | Cloudflare OSS Binding 或 Docker 地址      |
| `USER_OSS_API_KEY`                                       | secret           | User Worker 调用 OSS 写接口的内部密钥      |

`USER_OSS_API_KEY` 与 OSS Worker 的 `OSS_INTERNAL_API_KEY` 使用同一密钥值，但以各自服务前缀
分别写入两个 Worker Secret；`make cloud-secret` 会从环境文件的 `OSS_INTERNAL_API_KEY` 安全
复制到 User Worker，不把密钥写入生成的 Wrangler 配置。

管理员初始化命令额外使用 `USER_ALLOW_DATABASE_WRITE`、`USER_BOOTSTRAP_ADMIN_USERNAME`、
`USER_BOOTSTRAP_ADMIN_EMAIL` 和 `USER_BOOTSTRAP_ADMIN_PASSWORD`，避免误连接真实数据库后
写入，并遵循 `S_E` 命名规则。

DEV 首个管理员使用交互命令创建：

```bash
make admin-create dev
```

命令会先补齐 User migration，从 `.env.dev` 读取数据库连接，然后提示输入用户名、邮箱和两次
隐藏密码。这个便捷入口只接受 `dev`，不会连接 PROD；底层脚本原有的显式环境变量模式仍可用于
受控的非交互流程。

## 10. 测试策略

默认测试通过按用例配置的 Repository port mock 和 Service mock 隔离数据库，不维护通用
In-Memory User Repository。HTTP 测试直接注入 User Service，默认单元测试不重复模拟
PostgreSQL Adapter 行为；OAuth、Token、密码散列和对象存储使用聚焦场景的小型 Fake 或
mock。

必须覆盖：

- Hub User 注册、输入规范化、自动登录；
- 新密码长度必须位于闭区间 `[5, 32]`，由 infra Password Validator 统一校验；
- Hub User 与 Admin User 同邮箱时仍保持身份隔离；
- Admin 登录签发 `actor_type=admin`；
- 不存在 Admin 公开注册 API；
- 只有 active Admin User 可以创建、查看、编辑和软删除 Admin User；
- `X-Admin-ID` 不能代替 `X-User-ID` 访问 Hub User 本人接口；
- 同时存在 `X-User-ID` 与 `X-Admin-ID` 时拒绝请求；
- 头像上传接口拒绝匿名调用，设置接口拒绝其他 Hub User 的 OSS path；
- 联系方式接口执行完整替换、允许空对象清空，并拒绝无国际区号的 `phone`；
- 重复邮箱、错误密码、禁用身份和非法输入；
- Google ID Token 签名、issuer、audience、有效期和 verified email 校验；
- GitHub code + PKCE 交换、稳定数字 ID 和 primary verified email 选择；
- OAuth 首次创建、同邮箱绑定、重复登录以及无已验证邮箱场景；
- JWT 可由自身 JWKS 验证，且 issuer/audience/actor type 正确；
- Gateway 只接受 `token_use=access`，Refresh JWT 不能生成可信身份头；
- Hub/Admin Refresh 路由隔离，过期、畸形、跨 Actor Type、disabled 和软删除身份刷新均失败；
- Drizzle Schema 与 migration 的表和关键列一致；
- 健康检查和数据库就绪检查；
- OpenAPI 静态产物与代码一致；
- TypeScript、Lint、测试、构建通过。

不在单元测试中连接真实 Cloudflare 或远端 PostgreSQL。

## 11. 实施计划与状态

| 迭代 | 内容                                                | 状态   |
| ---- | --------------------------------------------------- | ------ |
| U0   | 对照 PRD 审计现有身份、JWT、数据库和运行时实现      | 已完成 |
| U1   | 固化 Admin 无公开注册、身份存储隔离和可信身份头测试 | 已完成 |
| U2   | 校验并更新 User OpenAPI 静态产物                    | 已完成 |
| U3   | 运行 User Worker 类型检查、测试、Lint 和构建        | 已完成 |
| U4   | 增加由 active Admin User 创建管理员的受保护 API     | 已完成 |
| U5   | 将 Drizzle table 数据契约归入 domain                | 已完成 |
| U6   | 从 table 推导 User 模型，并保持独立 API DTO         | 已完成 |
| U7   | 将 Service 错误类型统一归入 domain/error.ts         | 已完成 |
| U8   | 将 HTTP DTO 与 Zod/OpenAPI Schema 合并为单一来源    | 已完成 |
| U14  | 接入头像 OSS 上传与设置 API                         | 已完成 |
| U15  | 增加头像 API 的 Docker 冒烟边界检查                 | 已完成 |
| U16  | 补齐 User Worker 的 OSS 内部密钥部署流程            | 已完成 |
| U17  | 改为头像二进制上传并接入 OSS 图片压缩               | 已完成 |
| U18  | 增加无服务端 Session 的长期 Refresh JWT             | 已完成 |
| U19  | 接入 Google Identity Services 与 GitHub OAuth 登录  | 已完成 |
| U20  | 增加 Hub User 可扩展联系方式 JSONB 与更新接口       | 已完成 |
| U22  | 补齐 Admin User 目录、资料、状态和软删除接口        | 已完成 |
| U23  | 增加 Hub User 昵称自助更新和 Refresh JWT 注销       | 已完成 |

## 12. 当前实现审计

截至 2026-10-22：

- 注册、密码/OAuth 登录、两类 Token 刷新、Hub User `me`、JWKS、健康检查均已实现；
- Hub User 可通过受保护接口完整替换可扩展联系方式；
- 首个 Admin User 通过受保护的 CLI 创建，后续 Admin User 可由 active Admin User 通过 API 创建；
- PostgreSQL Repository、内存测试 Repository、bcrypt 和 RS256 adapter 已实现；
- domain 同时导出 Drizzle table 数据契约及其推导的完整 `User` 类型，Repository 不再二次映射数据库行；
- API 使用独立 `UserResponse` 子集，不暴露密码、软删除和登录审计字段；
- Cloudflare 与 Docker 入口已实现；
- Admin 登录和 Hub User 本人接口的 OpenAPI 描述已明确账号创建与可信身份头边界；
- 回归测试明确覆盖 Admin 无公开注册、同邮箱双身份凭据隔离和 Admin 身份不能冒充 Hub User；
- U18 最终检查通过：Prettier、ESLint、全仓 TypeScript 检查、32 个测试文件共 130 项测试、
  OpenAPI 生成校验、Shell 语法检查、五个 Worker 的 Cloudflare dry-run 和 Docker bundle 构建；
- U19 接入 Google ID Token 验签与 GitHub authorization code + PKCE 交换；OAuth 回归测试纳入
  全仓质量检查；
- 使用独立 Compose project 和全新 PostgreSQL 数据卷完成 25 项 Docker 冒烟请求，包含登录、
  Refresh JWT 刷新和使用新 Access JWT 访问 `/me`。

## 13. 迭代记录

### 2026-10-18 / U0

- 根据 PRD 将第一版范围收敛为身份基础设施；
- 明确 Admin User 不公开注册；
- 明确 Developer Profile 不属于 User Worker；
- 完成现有实现和测试基线审计。

### 2026-10-18 / U1

- 增加同邮箱 Hub User 与 Admin User 不能串用密码的回归测试；
- 增加 `/api/v1/admin/register` 不存在的契约测试；
- 增加 `X-Admin-ID` 不能访问 Hub User `me` 接口的回归测试。

### 2026-10-18 / U2

- 在 Admin 登录 OpenAPI 中明确管理员只允许内部受控创建；
- 在 Hub User `me` OpenAPI 中明确可信身份头和 Actor Type 限制；
- 重新生成并校验 JSON/YAML OpenAPI 静态产物。

### 2026-10-18 / U3

- `pnpm format:check` 通过；
- `pnpm lint` 通过；
- `pnpm --filter @wayline/user-worker typecheck` 通过；
- `pnpm exec vitest run apps/user-worker` 通过，共 12 项测试；
- `pnpm api:check -- --service user` 通过；
- `pnpm --filter @wayline/user-worker build` Cloudflare dry-run 构建通过。

### 2026-10-18 / U4

- 决定新增 `POST /api/v1/admin/users`，不复用公开注册语义；
- 首个管理员继续通过 CLI 初始化；
- 接口必须验证可信 `X-Admin-ID` 对应一个仍为 active 的 Admin User。
- 将 Hub User 身份 API 统一到 `/api/v1/user/*`，不保留 `/api/v1/hub/*` 兼容别名；
- Admin User 身份 API 保持 `/api/v1/admin/*`。
- 完成 Controller、Service、Repository、PostgreSQL adapter 和 OpenAPI 实现；
- 覆盖 active Admin 创建成功、匿名/Hub User 拒绝、伪造身份拒绝和 disabled Admin 拒绝；
- 更新 Gateway 路由测试、Compose 冒烟脚本和迁移文档中的 User API 路径；
- 通过 U4 的格式、Lint、类型、User/Gateway 测试、OpenAPI、Shell 和构建检查。

### 2026-10-19 / U5

- 将 `user-schema.ts` 中的 Drizzle table 数据契约合并到 `domain/user.ts`；
- PostgreSQL Repository 改为引用 domain 导出的 table 契约，infra 不再维护重复的 Schema 文件；
- 同步全局 DDD 分层约定并将数据契约测试移动到 domain。

### 2026-10-19 / U6

- `User` 改为由 `hub_user` table 的 `$inferSelect` 推导，Admin User 复用相同结构；
- 创建用户时显式初始化 `isDeleted`、登录信息和创建/更新时间，完整遵循领域数据契约；
- PostgreSQL Repository 直接读写完整 `User`，移除重复的行转换；
- Repository 默认排除软删除用户，并由 Service mock 测试相应业务分支；
- `UserResponse` 继续作为独立 API 子集，敏感字段不会进入 HTTP 响应。
- 全仓 14 个测试文件共 43 项测试及完整 `pnpm check` 通过。

### 2026-10-19 / U7

- User Service 使用的业务错误和 Token Issuer 配置错误统一定义在 `user/domain/error.ts`；
- Health Service 使用的 `HealthUnavailableError` 移入 `health/domain/error.ts`；
- 删除复数命名的 `errors.ts`，Service 层不再声明或临时构造自己的错误类型；
- 同步全局 DDD 分层约定。

### 2026-10-19 / U8

- 注册、登录、Admin 创建、User/Auth/JWKS 和 Health DTO 改为从 Zod Schema 推导；
- controller 直接复用 app contract 做运行时校验和 OpenAPI 生成，不再重复声明同一字段；
- `UserResponse` 仍是完整数据库 User 的显式安全子集，不暴露密码、软删除或登录审计字段；
- User OpenAPI JSON/YAML 保持不变，domain 和 service 未引入 Hono/OpenAPI 依赖；
- 全仓 `pnpm check` 通过，包括 16 个测试文件共 48 项测试、OpenAPI 一致性、四个 Worker 构建和 Docker 构建；
- 文档版本更新为 0.8。

### 2026-10-19 / U9

- User 与 Health Router 改用 `@wayline/platform/http/contract` 的共享 Schema 和 envelope factory；
- User 的资源 Schema、业务错误和 Router 仍由 User Worker 独立拥有，不共享业务 handler；
- 删除 User Router 内重复的 success、JSON body 和 JSON response helper；
- Zod 统一升级到 4.6.7，OpenAPI 与 HTTP 行为保持不变；
- 文档版本更新为 0.9。

### 2026-10-19 / U10

- User 用例 module 改为返回 transport-neutral 的认证结果或领域 User，不再返回 snake_case HTTP DTO；
- controller Presenter 独占 `access_token`、`token_type`、`expires_in` 和安全 User 子集映射；
- Presenter 返回值继续由 Zod 响应类型约束，密码、状态、软删除和登录审计字段不会进入响应；
- 新增 Presenter interface 测试，OpenAPI 与 HTTP 行为保持不变；
- 文档版本更新为 0.10。

### 2026-10-19 / U11

- User 删除本地重复的 Actor Type，以 common enum 统一 JWT、可信身份头与 Repository 登录记录；
- Router 通过 `@wayline/common/identity` 解析、规范化并验证可信身份头；
- `getHubUser` 与 Admin 校验继续负责账号存在性和 active 状态，不再承担 Header 解析；
- 错误身份类型或双身份头统一返回 `410006 / 403`，缺失或畸形 ID 继续返回 `410005 / 401`；
- 文档版本更新为 0.11。

### 2026-10-19 / U12

- Hub User 与 Admin User 数据契约新增可空 `avatar_uri`，并提供可回滚 SQL migration；
- User API 响应增加 `avatar_uri`，注册和创建账号时显式初始化为 `null`；
- `avatar_uri` 明确定义为 OSS object path，禁止持久化 Supabase URL、签名 URL 或 Gateway URL；
- 更新 Presenter 测试并重新生成 User OpenAPI 静态产物。

### 2026-10-19 / U13

- 新增头像存储领域端口和申请上传、设置头像用例，Service 不依赖具体 OSS transport；
- 头像对象按 Hub User ID 隔离，文件名固定为 `<用户名>-<原始文件名 MD5>`；
- 设置头像前验证 OSS path 归属和对象存在性，Repository 只更新 `avatar_uri` 与 `updated_at`；
- 新增 `410007` 头像对象不存在和 `410008` 头像存储不可用错误；
- 使用跨 Cloudflare Worker 与 Docker 运行时的纯 ESM MD5 实现，并为命名与用例补充单元测试。

### 2026-10-19 / U14

- 新增 `POST /api/v1/user/avatar/upload-url` 与 `PATCH /api/v1/user/avatar`；
- 新增 User→OSS infra adapter，统一使用 common `OssClient` 并把 OSS 404 映射为 User 领域错误；
- Cloudflare 通过私有 OSS Service Binding 调用，Docker 通过内部 HTTP 地址调用；
- User Worker 只返回临时上传 URL，并只持久化 OSS 返回的 object path；
- 更新运行时配置、集成测试、OpenAPI 和头像上传流程说明。

### 2026-10-19 / U15

- Docker 冒烟测试新增头像上传未认证检查；
- Docker 冒烟测试新增跨用户 OSS path 拒绝检查；
- 测试不依赖真实 Supabase Storage，可在本地隔离 Compose 环境稳定执行。

### 2026-10-19 / U16

- `make cloud-secret` 同时上传 User JWT 私钥和 `USER_OSS_API_KEY`；
- User 的 OSS 密钥复用环境文件中的 `OSS_INTERNAL_API_KEY` 值，但以 User 前缀写入目标 Worker；
- Secret 值继续通过标准输入交给 Wrangler，不进入命令行参数、日志或生成配置。

### 2026-10-19 / U17

- 以 `POST /api/v1/user/avatar` multipart 二进制上传替代申请签名上传 URL；
- 上传与 `PATCH /api/v1/user/avatar` 选择头像保持两个独立用例，上传不会隐式修改用户资料；
- User 校验图片 MIME、魔数和 10 MiB 上限，并通过 OSS Client 请求图片压缩；
- OSS Worker 增加可选图片压缩能力，统一输出最长边 512px、质量 82 的白底 JPEG；
- OSS Client 增加 `uploadObject()`，上游可通过 `compressImage` 按需启用压缩。

### 2026-10-19 / U18

- 试点阶段采用长期 Refresh JWT，不创建服务端 Session 表；
- Refresh JWT 使用独立 audience 和 `token_use=refresh`，不能作为 Access JWT 访问业务 API；
- 刷新时重新检查 Hub User 或 Admin User 的存在性、软删除状态和禁用状态；
- 试点阶段支持通过 `jti` 撤销单个 Refresh JWT，不承诺 Access JWT 主动撤销、全设备退出或重放检测；
- 将不透明 Refresh Token、服务端 `auth_session`、原子轮换与重放检测记录为正式阶段演进方案。
- 新增 Hub User 与 Admin User 独立刷新路由，两者共享 User Service 刷新逻辑；
- 登录和注册返回 Access JWT、Refresh JWT 及各自有效期，刷新只返回新的 Access JWT；
- `@wayline/common/identity` 新增 `TokenUse`，User 与 Gateway 不再使用裸字符串表达 Token 用途；
- Gateway 同时校验 Access audience 和 `token_use=access`，拒绝把 Refresh JWT 解析为可信身份；
- Docker 冒烟流程增加“登录、刷新、使用新 Access JWT 访问本人资料”。

### 2026-10-19 / U19

- 新增 Google Identity Services ID Token 登录，使用 Google 远程 JWKS 校验签名、issuer、
  audience、有效期和已验证邮箱；
- 新增 GitHub OAuth App authorization code 登录，强制前端使用 state、PKCE S256 和
  `user:email` scope；
- GitHub access token 只用于当次读取稳定数字用户 ID 与已验证邮箱，不持久化也不签发给客户端；
- 启用 `hub_user_identity` 运行时模型，首次登录创建无密码 Hub User，同邮箱账号自动绑定；
- PostgreSQL 使用事务和 advisory lock 原子解析/创建用户与身份，避免并发重复记录；
- 增加 OAuth API、错误码、Cloudflare/Docker 配置、提供商 adapter 和回归测试。

### 2026-10-19 / U20

- Hub User 与共享用户数据契约新增非空 `contact_info` JSONB，已有记录自动回填空对象；
- 新增 `POST /api/v1/user/contact`，仅允许 active Hub User 完整替换本人联系方式；
- 联系方式渠道键可扩展，限制数量和单值长度，并要求 `phone` 使用 E.164 国际号码；
- User API 响应统一返回 `contact_info`，注册、Admin 创建和 OAuth 首次登录显式初始化为空对象；
- 增加可回滚 migration、DTO 验证、Service、Repository、Presenter 和 HTTP 回归测试。

### 2026-10-20 / U22

- 在现有 `POST /api/v1/admin/users` 上补充分页列表，并支持状态筛选；
- 新增 Admin User 详情、资料与状态编辑、幂等软删除接口；
- 后台响应包含状态、最后登录时间和创建/更新时间，不暴露密码哈希或登录 IP；
- 补充内存与 PostgreSQL Repository、OpenAPI 和 HTTP 回归测试。

### 2026-10-22 / U23

- 新增 `PATCH /api/v1/user/me`，只允许 active Hub User 更新本人的 `username`；
- 新增 `POST /api/v1/user/logout`，校验 Access JWT 的可信 Hub User 身份与请求中 Refresh JWT 的主体、Actor Type 一致；
- Hub User 与 Admin User 共用单 Token 撤销逻辑，撤销表只保存 `jti`、主体、到期时间和撤销时间；
- 新增 DTO、Service 和 HTTP 回归测试，并更新 OpenAPI 契约。

### 2026-10-24 / U24

- 新增 `POST /api/v1/internal/hub-users/lookup`：单次最多 100 个 Hub User id，返回用户名与头像，供 Hub 的组织成员与邀请视图补显示名；
- Repository 新增 `findHubUsersByIds`，只投影 `id/username/avatar_uri` 三列，未知与已软删除的 id 直接省略；
- 该路由不做身份鉴权，只要求 `X-Tenant-ID` 存在，对外不可达依赖 Gateway 剥离该头与服务不直接暴露公网（见 §5.2 信任模型）；
- 补充批量去重、空集合与超限拒绝、缺失内部头 401、响应不含邮箱的回归测试。

### 2026-10-25 / U25

- 文档同步：CLI 设备授权与会话链路纳入 §5.1 路由表、§6.5 Claims 与 §7 表清单；
- `user.cli_device_authorization` 与 `user.cli_session` 由 `migrations/user/000006_add-cli-auth.up.sql` 引入；
- CLI Access JWT 补充 `azp` 与 `sid` 两项 Claim，Gateway 据此识别 CLI 调用并施加白名单。
