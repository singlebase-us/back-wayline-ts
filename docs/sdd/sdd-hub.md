# Hub Worker 软件设计说明

> 状态：MVP 已完成
>
> 版本：0.14
>
> 最后更新：2026-10-19
>
> 需求来源：[Wayline 工作台 PRD](../prd/prd.md)
>
> 接口草案：[Hub Worker RESTful API 草案](./api-hub.md)
>
> 范围说明：本文给出 Hub Worker 的总体开发计划；H0-H4 的“Hub 基础 MVP”已按审批范围实现。任务图系统在后续阶段单独设计和开发。

## 1. 目标

Hub Worker 是 Wayline 的客户协作领域服务。完整目标是承载 Organization、Membership、Developer Profile，以及后续的任务图、评论和服务工时。

当前 Hub 基础 MVP 只交付不依赖任务图的最小后端能力：

- Hub User 创建和查询 Organization；Organization Owner 可以重命名、暂停、恢复和归档 Organization；
- Admin User 通过独立的后台 API 列出、查看和软删除 Organization；
- 创建 Organization 时，在同一事务中建立唯一 Owner Membership；
- Organization Member 只读查询自己具有 Membership 的 Organization；
- Hub User 通过对外 API 查询 Developer Profile，Admin User 通过后台 API 创建、查询和修改 Developer Profile；
- 对所有写操作记录操作者、请求 ID、资源和变更摘要；
- Hub 业务资源的删除统一使用软删除，禁止通过业务代码物理删除；
- 提供稳定的错误码、OpenAPI、数据库 migration 和自动化测试；
- 保持 Cloudflare Worker 与 Docker 两种运行时可用。

本阶段是完整 PRD MVP 的前置切片，不宣称已经满足 PRD 中包含任务图的全部验收标准。

## 2. 范围与非目标

### 2.1 当前实施范围

| 资源                    | 当前能力                                                         |
| ----------------------- | ---------------------------------------------------------------- |
| Organization            | 对外：Hub User 创建，Member 读，Owner 改；后台：Admin 读、软删除 |
| Organization Membership | 创建 Organization 时自动创建 Owner Membership；暂无管理 API      |
| Developer Profile       | 对外：Hub User 读；后台：Admin 创建、读、改；暂无删除 API        |
| Audit Event             | 随业务写事务追加，只供后端追踪，暂无公开查询 API                 |
| Health / Readiness      | 保持现有接口并验证数据库连接                                     |

### 2.2 明确排除

当前不设计表、不提供 API、也不创建占位 module 的内容：

- Delivery Request；
- Task Node、Summary Node 与 Dependency Edge；
- DAG 校验、任务状态、负责人和预计工时；
- 任务分组，包括 Organization 创建时的默认分组；
- 评论、附件、实际工时、订阅与额度；
- 邀请、Collaborator 加入/移除、Owner 转让或退出；
- AI 分析、MCP、通知、支付和任何前端页面。

“新建 Organization 自动创建默认任务分组”依赖任务分组模型，因此本阶段暂不满足该项 PRD 规则。进入任务图阶段时，必须通过新 migration 为已有 Organization 回填默认分组，再开放任务图 API。

## 3. 设计决策

以下内容随本文一起审批；批准后作为当前迭代的实现基线。

### 3.1 Hub User 创建和治理 Organization

Organization 属于客户协作空间，由 Hub User 创建和治理：

- `POST /api/v1/organizations` 由 Hub User 调用；
- Owner Hub User ID 只能取自 Gateway 注入的可信 `X-User-ID`，请求体不能指定 Owner；
- 创建者自动成为唯一 Owner；
- 任意 Organization Member 可以查询组织；
- 只有 Owner 可以重命名、暂停、恢复和归档组织；
- Admin User 通过独立后台 API 列出、查看和软删除 Organization，但不代替客户创建、重命名或变更业务状态。

### 3.2 Membership 先保留模型，暂不开放治理

- Membership 是组织访问控制的唯一依据，不用 `owner_hub_user_id` 直接代替成员查询；
- Organization 创建时自动写入一条 `owner` Membership；
- 表结构允许未来的 `collaborator`，但当前没有创建 Collaborator 的业务入口；
- Owner Membership 当前不能被修改或软删除；当前不实现 Owner 转让；
- 一个 Hub User 可以拥有多个 Organization Membership，在同一 Organization 内只能有一个角色。

### 3.3 Developer Profile 独立于身份

Developer Profile 不关联 Admin User 或 Hub User，不具有登录和授权能力。当前同时提供 Hub User 对外只读 API 和 Admin 后台维护 API；两套 Router 共享 Developer Profile Service，但独立执行身份提取、输入校验和 OpenAPI 声明。

### 3.4 业务删除统一使用软删除

- Organization、Membership、Developer Profile 以及后续任务、评论等 Hub 业务资源均使用 `is_deleted` 布尔字段表示软删除，与仓库现有 DDD 约定保持一致；
- 执行软删除时设置 `is_deleted = TRUE`，并更新 `updated_at`（具有 `updated_at` 的资源）；
- Repository 的默认读取、列表和唯一性判断只考虑 `is_deleted = FALSE` 的记录；
- 软删除必须与审计事件在同一事务中完成，不级联物理删除关联历史；
- `archived` 是 Organization 的业务生命周期状态，不等同于软删除；
- 当前阶段开放 Admin Organization 软删除 API；Membership 和 Developer Profile 暂无删除 API，但模型和 Repository 必须遵循软删除规则；
- Admin 可以软删除任意未软删除 Organization，不受 Organization 状态或 Membership 限制；
- 软删除 Organization 只标记 Organization 本身，Membership 作为历史记录保留；所有成员查询通过未删除 Organization 条件立即失效；
- 重复软删除同一 Organization 返回同一成功结果，保持幂等；
- Audit Event 是只追加记录，不提供删除操作；保留期限需要单独的数据治理决策；
- migration 回滚、测试数据库清理等运维操作不属于业务删除，可以按受控流程删除表或测试数据。

### 3.5 Organization 状态规则

| 当前状态    | Owner 可执行操作   | Member 可读 | 后续状态                |
| ----------- | ------------------ | ----------- | ----------------------- |
| `active`    | 重命名、暂停、归档 | 是          | `suspended`, `archived` |
| `suspended` | 重命名、恢复、归档 | 是          | `active`, `archived`    |
| `archived`  | 只读               | 是          | 无                      |

归档是终态。保留成员只读访问，保证客户仍能查看历史数据；后续若产品决定归档后不可见，应通过新决策调整，而不是在 Repository 中隐式过滤。

### 3.6 对外与后台 API 分离 Router、共享 Service

同一资源在客户侧和后台侧分别提供 API，不复用 Router：

- 对外 Router 使用不带 `/admin` 的路径，只接受可信 `X-User-ID`；
- 后台 Router 使用 `/api/v1/admin/*` 路径，只接受可信 `X-Admin-ID`；
- 两套 Router 分别声明鉴权、参数、响应和 OpenAPI operation，不能互相调用或用条件分支混成一个 Router；
- 相同业务能力共享同一个 Service 和 Repository，不复制查询与领域规则；
- Router 根据可信身份头构造不可由请求体覆盖的 Actor Context；Service 根据 Actor Type 和 Organization Membership 应用数据范围；
- 对外 Organization 列表只返回当前 Hub User 具有有效 Membership 的记录，后台 Organization 列表返回全部未软删除记录并提供软删除操作；
- Developer Profile 的对外列表/详情与后台列表/详情复用查询 Service，后台写操作仍由同一 Service 执行 Admin 权限检查。

共享 Service 不等于共享权限：访问范围必须作为应用层规则显式测试，不能只依赖 Router 路径区分。

## 4. 上下文与信任边界

### 4.1 数据所有权

Hub Worker 独占 PostgreSQL 的 `hub` Schema，拥有：

- Organization；
- Organization Membership；
- Developer Profile；
- Hub 业务审计事件；
- 后续的任务图、评论和工时模型。

User Worker 继续独占 Hub User 与 Admin User 身份。Hub 表中的 User ID 都是逻辑引用，不建立跨 Schema 外键，也不直接读取 User 表。

### 4.2 调用与身份

- Gateway 是唯一公网入口；外部路径使用 `/hub` 前缀，转发到 Hub Worker 时去掉此前缀；
- Gateway 验证 JWT、删除调用方伪造的内部身份头和原始 `Authorization`；
- Hub Worker 只接受 Gateway 注入的 `X-User-ID` 或 `X-Admin-ID`；
- 对外 API 只接受 `X-User-ID`，后台 API 只接受 `X-Admin-ID`，两类身份不能互相替代；
- 资源 ID、Owner ID 或请求体中的 User ID 永远不能充当调用者身份；
- Hub Worker 不直接暴露公网，Docker 网络也只把 Gateway 作为业务入口。

Hub Worker 当前无法读取 User Worker 的账号状态。已由 Gateway 验证且未过期的 Hub User 或 Admin User JWT 在账号刚被禁用后仍可能短暂有效，该限制与现有短期访问令牌模型一致；主动撤销或逐请求状态查询不在本阶段范围。

## 5. 领域模型

### 5.1 Organization

```text
Organization
├── id: UUID
├── ownerHubUserId: UUID（User 上下文逻辑引用）
├── name: string（trim 后 1..255）
├── status: active | suspended | archived
├── createdAt: timestamptz
├── updatedAt: timestamptz
└── isDeleted: boolean
```

不变量：

- 新建状态固定为 `active`；
- 创建时必须同时产生与 `ownerHubUserId` 一致的 Owner Membership；
- 同一个 Owner 可以拥有多个同名 Organization；本阶段不增加名称唯一约束；
- `archived` 是不可逆终态；
- 更新时由服务写入新的 `updatedAt`。

### 5.2 Organization Membership

```text
OrganizationMembership
├── id: UUID
├── organizationId: UUID（Hub 内部外键）
├── hubUserId: UUID（User 上下文逻辑引用）
├── role: owner | collaborator
├── isDeleted: boolean
├── createdAt: timestamptz
└── updatedAt: timestamptz
```

不变量：

- 有效记录中的 `(organizationId, hubUserId)` 唯一；
- 每个 Organization 最多一个 `owner` Membership；
- 当前唯一写入路径在 Organization 创建事务中产生 Owner Membership；
- 当前不提供会令 Organization 失去 Owner 的操作。

### 5.3 Developer Profile

```text
DeveloperProfile
├── id: UUID
├── name: string（trim 后 1..128）
├── avatarUrl: string | null（HTTP/HTTPS 或 avatar/<MD5>.jpg，最大 2048）
├── bio: string（trim 后最大 4000）
├── technologyStack: string（trim 后最大 4000）
├── strengths: string（trim 后最大 4000）
├── isDeleted: boolean
├── createdAt: timestamptz
└── updatedAt: timestamptz
```

姓名必填，其余展示字段允许为空字符串或 `null`。新上传头像只持久化 OSS object path；历史
HTTP/HTTPS 头像地址继续兼容。本阶段不加入可用状态、身份关联、组织关联或任务关联。

### 5.4 Audit Event

```text
AuditEvent
├── id: UUID
├── actorType: user | admin
├── actorId: UUID
├── action: string
├── resourceType: organization | developer_profile
├── resourceId: UUID
├── organizationId: UUID | null
├── requestId: string
├── changes: jsonb
└── createdAt: timestamptz
```

`changes` 只记录允许公开给内部运维的变更摘要，不记录凭据、令牌或完整请求头。业务变更与对应 Audit Event 必须在同一数据库事务中提交。

## 6. API 契约

Gateway 对外地址以 `/hub` 开头；下表列出 Hub Worker 内部路径。例如，客户端访问 `/hub/api/v1/organizations`，Hub Worker 收到 `/api/v1/organizations`。

完整请求、响应、分页和路由草案见 [Hub Worker RESTful API 草案](./api-hub.md)。本节固定资源范围和权限边界；两份文档冲突时必须先修订并重新审批，不能由实现自行选择。

成功响应统一为：

```json
{
  "code": 0,
  "message": "ok",
  "data": {}
}
```

列表响应的 `data` 统一为：

```json
{
  "items": [],
  "next_cursor": null
}
```

列表默认 `limit=20`，允许范围为 1..100；`cursor` 是服务端生成的不透明字符串，按 `(created_at, id)` 稳定排序。
共享分页 module 统一负责 limit 校验、cursor 编解码、over-fetch、截断和 next cursor 生成；业务 module 只提供筛选条件、数据加载函数和 cursor 字段映射，不重复实现分页算法。

### 6.1 Hub User Organization API

| 方法    | 内部路径                     | 说明                                               |
| ------- | ---------------------------- | -------------------------------------------------- |
| `POST`  | `/api/v1/organizations`      | 创建 Organization；当前 Hub User 自动成为 Owner    |
| `GET`   | `/api/v1/organizations`      | 分页列出当前 Hub User 具有有效 Membership 的组织   |
| `GET`   | `/api/v1/organizations/{id}` | Member 读取组织，同时返回当前用户角色              |
| `PATCH` | `/api/v1/organizations/{id}` | Owner 重命名，或执行允许的暂停、恢复和归档状态转换 |

未加入目标 Organization 的 Hub User 统一获得 `404`，不区分资源不存在与无权访问，避免枚举组织。

创建请求：

```json
{
  "name": "Acme"
}
```

PATCH 只接受至少一个字段：

```json
{
  "name": "Acme Studio",
  "status": "suspended"
}
```

Owner 身份来自当前 Membership，不允许通过 PATCH 修改。Collaborator 调用 PATCH 返回 `403`。

### 6.2 Admin Organization API

| 方法     | 内部路径                           | 说明                                  |
| -------- | ---------------------------------- | ------------------------------------- |
| `GET`    | `/api/v1/admin/organizations`      | 后台分页列出全部未软删除 Organization |
| `GET`    | `/api/v1/admin/organizations/{id}` | 后台按 ID 读取未软删除 Organization   |
| `DELETE` | `/api/v1/admin/organizations/{id}` | 后台软删除 Organization               |

后台 Organization Router 与对外 Organization Router 分离，但共用同一个 Organization Service 和 Repository。Admin 查询和软删除不要求 Membership；本阶段不提供 Admin 创建、重命名或变更状态的 Organization API。

### 6.3 Hub User Developer Profile API

| 方法  | 内部路径                          | 说明                                   |
| ----- | --------------------------------- | -------------------------------------- |
| `GET` | `/api/v1/developer-profiles`      | 对外分页列出未软删除 Developer Profile |
| `GET` | `/api/v1/developer-profiles/{id}` | 对外按 ID 读取 Developer Profile       |

Developer Profile 只是展示实体；Hub User 读取它不会获得任何 Admin、Organization 或任务权限。

### 6.4 Admin Developer Profile API

| 方法    | 内部路径                                       | 说明                       |
| ------- | ---------------------------------------------- | -------------------------- |
| `POST`  | `/api/v1/admin/developer-profiles`             | 创建 Developer Profile     |
| `GET`   | `/api/v1/admin/developer-profiles`             | 分页列出 Developer Profile |
| `GET`   | `/api/v1/admin/developer-profiles/{id}`        | 按 ID 读取                 |
| `PATCH` | `/api/v1/admin/developer-profiles/{id}`        | 修改一个或多个展示字段     |
| `POST`  | `/api/v1/admin/developer-profiles/avatar`      | 上传头像图片，不修改资料   |
| `PATCH` | `/api/v1/admin/developer-profiles/{id}/avatar` | 验证并设置头像 path        |

### 6.5 软删除 API 约定

当前阶段只开放 `DELETE /api/v1/admin/organizations/{id}`。所有当前和后续删除路由均遵循：

- HTTP 可以使用 `DELETE` 表达删除意图，但持久化只能设置 `is_deleted = TRUE`；
- 重复删除应保持幂等，不物理删除行；
- 普通查询不得返回已软删除记录；
- 是否提供恢复接口必须按资源单独审批；
- 历史审计和仍被引用的数据不得因软删除丢失。

### 6.6 运维 API

| 方法  | 路径             | 说明                   |
| ----- | ---------------- | ---------------------- |
| `GET` | `/healthz`       | 进程存活，不访问数据库 |
| `GET` | `/readyz`        | 检查数据库连接         |
| `GET` | `/api/v1/health` | 服务状态兼容接口       |

### 6.7 错误码

| 错误码   | HTTP | 含义                                              |
| -------- | ---- | ------------------------------------------------- |
| `420001` | 400  | 请求格式、字段、分页参数或状态值不合法            |
| `420002` | 401  | 缺少或无法识别当前接口要求的可信身份              |
| `420003` | 403  | 已认证身份类型或 Organization 角色无权执行该操作  |
| `420004` | 404  | 资源不存在，或 Hub User 不具有目标组织 Membership |
| `420005` | 409  | 状态转换非法或唯一约束冲突                        |
| `420006` | 400  | 头像对象不存在                                    |
| `420007` | 503  | 头像存储暂时不可用                                |
| `500000` | 500  | 未处理的服务错误                                  |
| `500000` | 503  | 数据库等依赖不可用                                |

参数校验、领域错误和数据库唯一约束必须映射为稳定错误，不能把 SQL 错误内容返回给客户端。

## 7. 权限矩阵

| 操作                          | 匿名 | Hub User Owner   | Hub User Collaborator | Hub User（非成员） | Admin User   |
| ----------------------------- | ---- | ---------------- | --------------------- | ------------------ | ------------ |
| 创建 Organization             | 否   | 是               | 是                    | 是                 | 否           |
| 列出 Organization             | 否   | 仅自己的成员组织 | 仅自己的成员组织      | 空列表             | 后台读取全部 |
| 读取指定 Organization         | 否   | 只读             | 只读                  | 404                | 后台只读     |
| 重命名/变更 Organization 状态 | 否   | 是               | 否                    | 404                | 否           |
| 删除 Organization             | 否   | 否               | 否                    | 404                | 后台软删除   |
| 管理 Membership               | 否   | 本阶段无 API     | 本阶段无 API          | 否                 | 本阶段无 API |
| 读取 Developer Profile        | 否   | 对外只读         | 对外只读              | 对外只读           | 后台只读     |
| 创建/修改 Developer Profile   | 否   | 否               | 否                    | 否                 | 是           |

Controller 只负责提取可信身份、校验 HTTP 输入和转换响应；Membership 授权必须由 Service 调用 Repository 完成，不能只依赖路由前缀或客户端参数。

共享 Service 使用判别联合表示调用者，不接受来自 query/body 的 `is_admin`、`scope` 等越权开关：

```ts
type ActorContext = { type: "user"; id: string } | { type: "admin"; id: string };
```

对外 Router 只能构造 `user` Actor，后台 Router 只能构造 `admin` Actor。Organization Service 的列表用例根据 Actor 选择“Membership 范围”或“后台全量范围”；Developer Profile Service 的读用例允许两种 Actor，写用例只允许 `admin`。

## 8. 持久化与事务

SQL migration 是数据库结构的唯一事实来源，Drizzle Schema 只负责运行时类型映射。已经存在的 `000001_init-organization-model` 不原地修改。

实际 migration：

| Migration | 内容                                                                                     |
| --------- | ---------------------------------------------------------------------------------------- |
| `000002`  | 为 `organizations` 增加 `is_deleted`，并把现有索引调整为只覆盖未删除记录                 |
| `000003`  | 增加 `organization_memberships`、约束、索引，并为已有 Organization 回填 Owner Membership |
| `000004`  | 增加 `developer_profiles`、软删除字段、约束与稳定分页索引                                |
| `000005`  | 增加 `audit_events` 与资源、Organization、Actor 查询索引                                 |

关键数据库规则：

- Membership 的 `organization_id` 外键只指向 `hub.organizations`；
- 业务表外键不使用会物理删除历史数据的 `ON DELETE CASCADE`；
- Hub User ID 和 Admin User ID 不建立跨服务外键；
- Membership 使用独立 UUID 主键；只覆盖未删除记录的部分唯一索引分别保证成员不重复、一个 Organization 最多一个有效 Owner；
- 所有状态和角色使用 CHECK 约束；
- 所有时间使用 `TIMESTAMPTZ`；
- 业务 Repository 默认查询必须显式包含 `is_deleted = FALSE`；
- Organization 创建、Owner Membership 和审计事件在一个事务中提交；
- Organization/Profile 更新和审计事件在一个事务中提交；
- migration 必须能在空数据库完整 up/down，也必须能从现有 `000001` 数据安全升级。

Postgres adapter 需要提供显式事务能力；业务 Service 依赖 `HubTransaction` 抽象，不直接依赖 Drizzle 或 `pg`。

## 9. 代码结构

遵循仓库现有 DDD 分层约定，不为后续任务图创建空目录：

```text
apps/hub-worker/src/
├── module/
│   ├── health/
│   ├── organization/
│   │   ├── app/
│   │   ├── controller/
│   │   │   ├── organization-router.ts
│   │   │   └── admin-organization-router.ts
│   │   ├── domain/
│   │   ├── infra/
│   │   └── service/
│   │       └── organization-service.ts
│   ├── developer-profile/
│   │   ├── app/
│   │   ├── controller/
│   │   │   ├── developer-profile-router.ts
│   │   │   └── admin-developer-profile-router.ts
│   │   ├── domain/
│   │   ├── infra/
│   │   └── service/
│   │       └── developer-profile-service.ts
│   └── audit/
│       └── domain/
└── platform/
    ├── bootstrap/
    └── database/
```

- domain 将 Entity 与 Drizzle table 作为同一份数据契约维护，不依赖 Hono、`pg` 或 platform；
- 同一 module 的对外 Router 与 Admin Router 是两个文件，不能互相注册路由或共享 HTTP handler；
- 两套 Router 共享同一个 service；service 负责访问范围、授权、事务和审计编排，domain 负责规范化、默认值和状态转换等业务不变量；
- app 使用框架无关的 Zod Schema 维护请求/响应契约，并从 Schema 推导 DTO 类型；
- controller 将 app Schema 绑定到各自的 OpenAPI route，负责可信身份头和显式 Presenter；
- infra 引用 domain 数据契约，实现 PostgreSQL Repository；platform/database 实现事务；
- bootstrap 只负责依赖装配；
- 不跨 Worker 深度导入代码，Actor wire contract 与可信身份头解析复用
  `@wayline/common/identity`。

## 10. 测试策略

### 10.1 领域与 Service 测试

- Organization 名称规范化和状态转换；
- `archived` 不可恢复或修改；
- 创建 Organization 同时产生匹配的 Owner Membership 和 Audit Event；
- Admin 与 Hub User 身份类型不可互换；
- 任意已认证 Hub User 可以创建 Organization，创建者从可信身份头确定并自动成为 Owner；
- Collaborator 可以读取但不能重命名或变更 Organization 状态；
- Hub User 只能列出和读取自己的 Membership 组织；
- Admin User 通过相同 Organization Service 查询全部未软删除组织，不受 Membership 范围限制；
- Admin User 可以通过 Organization Service 幂等软删除组织，删除后对外和后台普通查询均不可见；
- Organization 软删除与 Audit Event 原子提交，Membership 历史行不被物理或软删除；
- 非成员读取统一返回 `420004`；
- Developer Profile 字段规范化与 URL 校验；
- Hub User 与 Admin User 通过同一 Developer Profile Service 获得一致的未软删除列表和详情；
- 每个写用例产生正确的审计摘要；
- 事务任一步骤失败时业务数据和审计均不提交；
- Repository 默认排除软删除记录，软删除不物理移除业务行或历史引用。

### 10.2 Repository 与 Schema 测试

- Drizzle 表名、列、类型与 SQL migration 一致；
- Membership 有效成员唯一、单 Owner、角色和组织外键约束；
- 软删除字段、有效记录部分唯一索引和默认查询条件；
- migration 从空库 up/down；
- migration 从只有 `000001` 且已有 Organization 的数据库升级并正确回填 Owner；
- 稳定分页不重复、不遗漏。

默认单元测试继续使用内存 Repository，不连接真实 Cloudflare 或远端 PostgreSQL。Migration 集成测试使用隔离的本地/CI PostgreSQL；若当前 CI 没有数据库服务，至少保留可独立运行的 migration 验证命令并在交付记录中说明实际执行结果。

### 10.3 HTTP、契约和跨服务边界测试

- 所有成功和错误响应符合统一 envelope；
- 无身份、错误身份类型、伪造身份头的请求被拒绝；
- 对外 Router 与后台 Router 使用不同路径和身份头，不能互相替代；
- 对外/后台列表分别验证 Membership 范围和后台全量范围；
- Gateway 会清除外部伪造的身份头并转发已验证主体；
- Hub OpenAPI 静态 JSON/YAML 与 controller 一致；
- `/healthz` 不访问数据库，`/readyz` 正确反映数据库故障；
- TypeScript、ESLint、Prettier、Vitest、OpenAPI check、Worker build 和 Docker build 全部通过。

## 11. 实施计划与审批门

| 迭代 | 内容                                                                     | 完成条件                                  | 状态     |
| ---- | ------------------------------------------------------------------------ | ----------------------------------------- | -------- |
| H0   | 审批本文，冻结当前范围、API、状态规则和错误码                            | 用户明确批准 `sdd-hub.md`                 | 已完成   |
| H1   | 完成 Membership migration、事务能力、Organization 领域与 Repository      | up/down、回填、约束和 Repository 测试通过 | 已完成   |
| H2   | 完成 Organization 对外/后台 Router、共享 Service、后台软删除、权限和审计 | 双 Router、数据范围、软删除、事务测试通过 | 已完成   |
| H3   | 完成 Developer Profile migration、对外/后台 Router、共享 Service 和审计  | 双 Router、校验、读写权限、分页测试通过   | 已完成   |
| H4   | 更新 OpenAPI 和文档，执行全仓质量门，修复回归                            | `pnpm check` 及 migration 集成验证通过    | 已完成   |
| H5   | 成员治理：邀请、Collaborator、Owner 转让/退出                            | 另行确认权限矩阵和生命周期后启动          | 暂缓     |
| H6   | 任务图系统：分组、Delivery Request、节点、边、DAG 事务、任务图 API       | 单独补充并审批任务图详细设计后启动        | 明确暂缓 |
| H7   | 评论与客户协作流程                                                       | 评论权限、编辑删除和附件策略确认          | 暂缓     |
| H8   | 工时、订阅额度、AI 分析与 MCP                                            | 各领域规则分别确认                        | 暂缓     |

H1-H4 每完成一个迭代，都必须同步更新本文的状态、实际设计偏差、验证结果和迭代记录，然后再进入下一迭代。任何会改变已审批资源范围、权限模型、公开 API 或数据库不变量的事项，都要先把提案写入本文并重新请求审批。

## 12. 当前实现基线

截至 2026-10-19，Hub 基础 MVP 已实现：

- Organization、Membership、Developer Profile 和 Audit Event 的领域模型、Drizzle Schema 与 PostgreSQL Repository；
- 显式的 `PostgresHubTransaction` 和可回滚的 `InMemoryHubTransaction`；
- Organization 与 Developer Profile 各自独立的对外、后台 Router，共享对应 Service；
- Organization 的 Membership 范围、Owner 状态治理、Admin 后台全量查询与幂等软删除；
- Developer Profile 的 Hub User 只读与 Admin 后台维护；
- 所有业务写操作的事务内审计；
- Gateway 的 `/hub` 路由、JWT 验证和可信身份头转发；
- Cloudflare Worker、Docker、健康检查、OpenAPI 和 PostgreSQL 连接边界；
- Service、Schema 与 HTTP 集成测试。

任务图、任务分组、Delivery Request、评论和工时没有创建表、API、module 或占位实现，继续保持暂缓。

## 13. 当前阶段验收标准

H4 完成时必须满足：

- 新 migration 可从空数据库和现有 `000001` 状态执行、验证并回滚；
- Hub User 可以创建和查询 Organization，创建者自动成为唯一 Owner；
- Owner 可以重命名、暂停、恢复和归档 Organization，Collaborator 只能读取；
- Admin 可以通过独立后台 Router 列出、查看和软删除 Organization，但不能代替 Hub User 创建、重命名或变更状态；
- Organization 创建必定原子地产生唯一 Owner Membership 和 Audit Event；
- Hub User 只能读取自己具有 Membership 的 Organization；
- Hub User 可以通过对外 Router 读取 Developer Profile；Admin 可以通过后台 Router 创建、读取和修改 Developer Profile；
- 每个同时面向用户和后台的资源使用两套 Router 和同一个 Service，不共享 HTTP handler；
- Organization、Membership 和 Developer Profile 具备一致的软删除数据规则，业务代码不物理删除；
- Admin 软删除 Organization 后，对外和后台普通查询均不再返回它，重复删除保持幂等，Membership 历史仍保留；
- Admin 身份不能冒充 Hub User，Hub User 身份不能调用 Admin API；
- 所有写操作与审计记录保持事务一致；
- OpenAPI、错误码和实际 HTTP 行为一致；
- `pnpm check` 通过，并记录 migration 集成验证结果；
- 本文的实施状态和迭代记录与代码一致；
- 代码中不存在任务图、任务分组或评论的半成品表、API 和空 module。

## 14. 后续任务图阶段的进入条件

H6 开始前至少要先确认并写入本文或独立附录：

1. Delivery Request、Task Node、Summary Node 的最终领域术语和边方向；
2. 默认任务分组的重命名、删除和归属规则，以及已有 Organization 的回填方案；
3. Task Node 状态机、负责人是否可空、预计工时的单位与来源；
4. 节点删除、图变更历史和执行中改图策略；
5. Admin 写入口与 Hub User 只读范围；
6. DAG 校验、唯一 Summary Node 和末端节点汇聚的事务算法；
7. 评论和工时是否与任务图同批交付。

在这些条件满足前，H6 保持暂缓。

## 15. 迭代记录

### 2026-10-19 / H0 草案

- 根据 PRD 和现有代码基线建立 Hub Worker 总体开发计划；
- 将当前实施范围收敛为 Organization、Owner Membership、Developer Profile 和 Audit Event；
- 初稿曾将 Organization 写操作错误分配给 Admin User；该设计已在 H0 修订中纠正；
- 明确不开发任务图系统，默认任务分组随任务图阶段一并暂缓；
- 文档进入待审批状态，尚未修改业务代码或数据库 migration。

### 2026-10-19 / H0 修订

- 更正 Organization 治理主体：由 Hub User 创建，创建者成为 Owner；
- 明确 Member 可查询，只有 Owner 可重命名、暂停、恢复和归档；
- 移除 Admin Organization 写 API 设计，Admin 不参与客户组织的创建和治理；
- 将所有 Hub 业务删除统一为 `deleted_at` 软删除，并明确归档不等于删除；
- 文档版本更新为 0.2，继续等待审批，仍未开始实现。

### 2026-10-19 / H0 第二次修订

- 为 Organization 增加独立的 Admin 只读 Router，后台可查询全部未软删除组织；
- 为 Developer Profile 同时定义 Hub User 对外只读 Router 和 Admin 后台维护 Router；
- 明确对外与后台 Router、鉴权和 OpenAPI 独立，但共享 Service、Repository 和领域规则；
- 共享 Service 根据可信 Actor Context 执行 Membership 范围或后台全量范围，客户端不能自行指定 scope；
- 文档版本更新为 0.3，继续等待审批，仍未开始实现。

### 2026-10-19 / H0 第三次修订

- Admin Organization API 增加软删除能力；
- 明确 Admin 可以列出、查看和软删除组织，但不能创建、重命名或变更组织业务状态；
- 软删除只标记 Organization，保留 Membership 历史，并使所有普通查询立即不可见；
- 文档版本更新为 0.4，继续等待审批，仍未开始实现。

### 2026-10-19 / H0-H3 实施

- 用户批准 SDD 后先提交文档，再开始实现；
- 按仓库统一约定将软删除持久化字段由草案中的 `deleted_at` 校正为 `is_deleted`，产品语义不变；
- 完成 Organization Membership、Developer Profile、Audit Event migration，以及 PostgreSQL/内存事务能力；
- 完成 Organization 和 Developer Profile 的双 Router、共享 Service、权限、分页、状态转换与事务审计；
- 路由层强制校验预期 Actor Type，防止 Admin 与 Hub User 互相替代；
- 新增 Service、Schema 和 HTTP 集成测试，未实现任何任务图相关内容。

### 2026-10-19 / H4 验证

- Hub OpenAPI JSON/YAML 已由 controller 重新生成；
- 6 个测试文件共 15 项测试通过，Hub Worker Cloudflare/Docker TypeScript 检查通过；
- migration 在隔离 PostgreSQL 中完成空库 up/down，以及从带既有 Organization 的 `000001` 状态升级和 Owner 回填验证；
- 在一次性 PostgreSQL 数据库中通过 Service、事务与真实 Repository 验证创建、查询、更新、审计和幂等软删除，测试库随后已清理；
- 从当前工作区完整构建 Docker 镜像，并在隔离的 Docker 网络与 PostgreSQL 容器中完成 20 项真实 HTTP 断言；数据库确认 Organization 已软删除、Membership 保留且只写入一条删除审计，临时资源随后已清理；
- 全仓格式、Lint、TypeScript、43 项测试、OpenAPI 一致性、四个 Worker 构建与 Docker 镜像构建全部通过。

### 2026-10-19 / 数据契约归位

- 将 Organization 与 Membership 的 Drizzle table 合并到 `domain/organization.ts`；
- 将 Developer Profile 与 Audit Event 的 Drizzle table 分别合并到对应 domain 文件；
- domain 导出 Entity 类型和 table 数据契约，infra 只保留 PostgreSQL Repository adapter；
- 文档版本更新为 0.6，并同步全局 DDD 分层约定。

### 2026-10-19 / 错误契约归位

- Organization 与 Developer Profile Service 使用的业务错误统一归入各自的 `domain/error.ts`；
- Health Service 使用的 `HealthUnavailableError` 移入 `health/domain/error.ts`；
- 删除复数命名的 `errors.ts`，Service 不再从其他 domain 文件获取错误类型；
- 文档版本更新为 0.7，并同步全局 DDD 分层约定。

### 2026-10-19 / 模块错误细分

- `shared/domain/error.ts` 只保留 Hub 错误基类，以及可信 Actor Header 冲突等跨模块边界错误；
- Organization 使用独立的 `OrganizationError`，区分身份类型无权操作、Owner 权限不足、资源不存在和状态冲突；
- Developer Profile 使用独立的 `DeveloperProfileError`，区分 Admin 权限不足、资源不存在和输入错误；
- 对外 HTTP 状态、`420001`—`420005` 错误码及 message 保持不变；
- 文档版本更新为 0.8。

### 2026-10-19 / HTTP 契约单一来源

- Organization、Developer Profile、分页和 Health 的请求 DTO 改为从 Zod Schema 推导；
- snake_case HTTP 字段通过请求 Schema transform 转换为 Service 使用的 camelCase，不再由 Router 手工搬运；
- 对外与后台 Router 继续独立，共享 app contract、Service 和 Presenter；
- Organization 与 Developer Profile Presenter 使用响应 Schema 的输出类型约束，数据库内部字段仍不会进入响应；
- OpenAPI JSON/YAML 保持不变，任务图系统仍未开始开发；
- 全仓 `pnpm check` 通过，包括 16 个测试文件共 48 项测试、OpenAPI 一致性、四个 Worker 构建和 Docker 构建；
- 文档版本更新为 0.9。

### 2026-10-19 / 游标分页 module 深化

- 共享分页 module 统一承担 limit 校验、cursor 编解码、over-fetch、截断和 next cursor 生成；
- Organization 与 Developer Profile 只提供数据加载和 cursor 字段映射，不再各自复制分页算法；
- Developer Profile Router 直接传递已验证的 query，不再进行相同字段的浅层搬运；
- OpenAPI 与对外分页行为保持不变，并新增分页 interface 回归测试；
- 文档版本更新为 0.10，任务图系统仍未开始开发。

### 2026-10-19 / 共享 HTTP contract module

- 成功/错误 Schema、JSON body/response 描述和运行时成功/分页 envelope 移入共享 platform module；
- Hub 的资源 Schema、Actor 提取、业务错误以及对外/后台 Router 继续由 Hub Worker 独立拥有；
- 清除 Organization、Developer Profile 与 Health Router 中重复的传输机制实现；
- Zod 统一升级到 4.6.7，解决跨 package Schema 类型不一致，OpenAPI 与 HTTP 行为保持不变；
- 文档版本更新为 0.11，任务图系统仍未开始开发。

### 2026-10-19 / 事务能力收窄

- PostgreSQL 与 in-memory 事务 adapter 继续组装 Hub 的完整 Repository 集合并保持原子性；
- Organization 用例的事务 interface 只暴露 Organization 与 Audit Repository；
- Developer Profile 用例的事务 interface 只暴露 Developer Profile 与 Audit Repository；
- 新增业务 module 仍在 adapter 内集中组装，但不会扩大已有用例可见的持久化能力；
- 文档版本更新为 0.12，任务图系统仍未开始开发。

### 2026-10-19 / 业务不变量归入 domain

- Organization domain 统一负责名称规范化、创建默认值、Owner Membership 构造和状态转换；
- Developer Profile domain 统一负责字段规范化、创建默认值、字段限制和审计变更摘要；
- app Zod Schema 与 Drizzle table 复用 domain 限制常量，避免长度约束多处漂移；
- service 只保留身份、访问范围、事务、Repository 与审计编排，领域行为通过 domain interface 测试；
- OpenAPI 与业务行为保持不变，文档版本更新为 0.13，任务图系统仍未开始开发。

### 2026-10-19 / 可信身份解析接入 common

- Hub 删除本地重复的 Actor 类型，以 `ActorType.HubUser` 与 `ActorType.AdminUser` 取代裸字符串；
- controller adapter 复用 `@wayline/common/identity` 解析、规范化并验证可信身份头；
- 缺失或畸形身份仍返回 401，双 Header 或错误身份类型仍返回 403，对外行为保持不变；
- Hub 业务错误继续由所属 module 映射，common 不依赖 Hub domain；
- 文档版本更新为 0.14，任务图系统仍未开始开发。
