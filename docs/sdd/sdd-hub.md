# Hub Worker 软件设计说明

> 状态：任务系统 MVP 已完成
>
> 演进说明：Delivery Request Revision、Graph Revision、Graph Mutation 和 Admin Draft 的运行时代码已移除；[N8N-like Delivery Request 工作流](./sdd-n8n-like-workflow.md) 已实现。本文 §5、§6、§8 已按当前代码重写，不再描述旧接口；仅迭代记录中提到的旧方案作为历史保留。2026-10-22 进一步确认节点评论属于执行态：Hub User/Agent 只读，Admin 代表 Developer Profile 写入；Developer Profile 是评论作者，实际 Admin User 只进入审计。
>
> 版本：0.25
>
> 最后更新：2026-10-25
>
> 需求来源：[Wayline 工作台 PRD](../prd/prd.md)
>
> 接口草案：[Hub Worker RESTful API 草案](./api-hub.md)
>
> 任务系统详细设计：[Task System 软件设计说明](./sdd-task-system.md)
>
> Agent CLI 接入：[Agent CLI 接入与鉴权](./sdd-agent-cli-auth.md)
>
> 邮箱邀请详细设计：[Organization 邮箱邀请设计](./sdd-organization-invitation.md)
>
> 范围说明：本文给出 Hub Worker 的总体开发计划；H0-H4 的“Hub 基础 MVP”和 H6 的数据库驱动任务系统 MVP 已完成。本文历史章节中的服务端异步 Agent、Agent 独立身份、AI Analysis 和 Graph Mutation 描述均已被上述当前 SDD 取代，不得作为新实现依据。

## 1. 目标

Hub Worker 是 Wayline 的客户协作领域服务。完整目标是承载 Organization、Membership、Developer Profile，以及后续的任务图、评论和服务工时。

当前已经交付以下后端能力：

- Hub User 创建和查询 Organization；Organization Owner 可以重命名、暂停、恢复和归档 Organization；
- Admin User 通过独立的后台 API 列出、查看和软删除 Organization；
- 创建 Organization 时，在同一事务中建立唯一 Owner Membership；
- Organization Member 只读查询自己具有 Membership 的 Organization，并可以列出组织成员；
- Organization Member 发起定向邮箱邀请，Owner 或发起人可以重发与撤销，受邀者匿名预览并接受后成为 Collaborator；
- Hub User 通过对外 API 查询 Developer Profile，Admin User 通过后台 API 创建、搜索、查询、修改和软删除 Developer Profile；
- Hub User 管理任务分组、创建和修订 Delivery Request，并只读任务图与节点评论；
- Admin User 管理 Delivery Request 状态，并通过带编辑租约的共享工作区 Version 与双确认流程维护正式任务图；
- 对所有写操作记录操作者、请求 ID、资源和变更摘要；
- Hub 业务资源的删除统一使用软删除，禁止通过业务代码物理删除；
- 提供稳定的错误码、OpenAPI、数据库 migration 和自动化测试；
- 保持 Cloudflare Worker 与 Docker 两种运行时可用。

本地 Agent API、实际工时、扩展评论、成员移除与 Owner 转让仍属于后续阶段；服务端 AI 分析不再属于产品方向。

## 2. 范围与非目标

### 2.1 当前实施范围

| 资源                    | 当前能力                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| Organization            | 对外：Hub User 创建，Member 读，Owner 改；后台：Admin 读、软删除                                            |
| Organization Membership | 创建 Organization 时自动创建 Owner Membership；成员列表对 Member 开放；Collaborator 经邮箱邀请加入          |
| Organization Invitation | 对外：Member 创建、列出、重发、撤销；受邀者匿名预览与接受；Resend 邮件投递已在 bootstrap 与 Docker 两侧接线 |
| Developer Profile       | 对外：Hub User 读；后台：Admin 创建、搜索、读、改、软删除                                                   |
| Audit Event             | 随业务写事务追加，只供后端追踪，暂无公开查询 API                                                            |
| Task System             | 详见独立 [Task System SDD](./sdd-task-system.md)                                                            |
| Health / Readiness      | 保持现有接口并验证数据库连接                                                                                |

### 2.2 明确排除

当前任务系统 MVP 不提供：

- AI/Agent 自动分析和自动状态流转；
- 评论编辑、删除、回复树、附件和提及；
- 实际工时、订阅与额度；
- 邀请邮箱的归属校验、成员移除、Owner 转让或退出；
- MCP、通知、支付和任何前端页面。

任务系统 migration 负责为已有 Organization 回填默认分组，并为后续新建 Organization 自动建立默认分组。任务 API 只开放已确认的最小能力，未列入 H6 的能力不创建占位接口。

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

### 3.2 Membership 模型与邮箱邀请治理

- Membership 是组织访问控制的唯一依据，不用 `owner_hub_user_id` 直接代替成员查询；
- Organization 创建时自动写入一条 `owner` Membership；
- Collaborator 由邮箱邀请产生：接受邀请即写入一条 `collaborator` Membership，邀请本身不能指定其他角色；
- `GET /api/v1/organizations/{id}/members` 对 Owner 与 Collaborator 同等开放，供前端区分“已是成员”和“可邀请”；
- Owner Membership 当前不能被修改或软删除；当前不实现 Owner 转让；
- 一个 Hub User 可以拥有多个 Organization Membership，在同一 Organization 内只能有一个角色。

邀请的完整设计见 [Organization 邮箱邀请设计](./sdd-organization-invitation.md)。

### 3.3 Developer Profile 独立于身份

Developer Profile 不关联 Admin User 或 Hub User，不具有登录和授权能力。当前同时提供 Hub User 对外只读 API 和 Admin 后台维护 API；两套 Router 共享 Developer Profile Service，但独立执行身份提取、输入校验和 OpenAPI 声明。

### 3.4 业务删除统一使用软删除

- Organization、Membership、Developer Profile 以及后续任务、评论等 Hub 业务资源均使用 `is_deleted` 布尔字段表示软删除，与仓库现有 DDD 约定保持一致；
- 执行软删除时设置 `is_deleted = TRUE`，并更新 `updated_at`（具有 `updated_at` 的资源）；
- Repository 的默认读取、列表和唯一性判断只考虑 `is_deleted = FALSE` 的记录；
- 软删除必须与审计事件在同一事务中完成，不级联物理删除关联历史；
- `archived` 是 Organization 的业务生命周期状态，不等同于软删除；
- 当前阶段开放 Admin Organization 与 Developer Profile 软删除 API；Membership 暂无删除 API；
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

### 3.7 客户需求与正式任务图分离

本节只保留 Hub 级别的领域关系；任务系统的完整模型、Module 所有权、版本与审批协议和测试策略以 [Task System SDD](./sdd-task-system.md) 为准。

- Delivery Request 是客户需求，不等同于已经确认的任务图；只有具有目标 Organization Membership 的 Hub User 可以创建；
- 创建人来自 Gateway 注入的可信 Hub User ID，请求体不能指定，Admin User 不能代替客户创建；
- Hub User 可以持续追加或调整需求标题与描述；任务图内容每次变更保存为新的不可变 Version，既有 Version 不覆盖；
- `delivery_requests` 保存当前标题、描述和状态，便于列表与当前详情读取；`delivery_request_versions` 以 JSONB 保存可回溯的完整图快照；
- 正式 Task Node 与 Dependency Edge 由内部写入口维护，Hub User 只能读取；
- DAG 无环、唯一 Summary Node、末端汇聚和整图变更原子性属于 domain/service 规则，不通过 PostgreSQL 递归函数或触发器实现；
- 数据库只承担外键、同一 Delivery Request 内连边、禁止自环、重复边、枚举值和局部唯一性等结构约束。

## 4. 上下文与信任边界

### 4.1 数据所有权

Hub Worker 独占 PostgreSQL 的 `hub` Schema，拥有：

- Organization；
- Organization Membership；
- Developer Profile；
- Hub 业务审计事件；
- 后续的任务图、评论和工时模型。

User Worker 继续独占 Hub User 与 Admin User 身份。Hub 表中的 User ID 都是逻辑引用，不建立跨 Schema 外键，也不直接读取 User 表；Hub 只在运行时通过用户服务的内部接口取展示名，不复制、不持久化账号资料。

### 4.2 调用与身份

- Gateway 是唯一公网入口；外部路径使用 `/hub` 前缀，转发到 Hub Worker 时去掉此前缀；
- Gateway 验证 JWT、删除调用方伪造的内部身份头和原始 `Authorization`；
- Hub Worker 只接受 Gateway 注入的 `X-User-ID` 或 `X-Admin-ID`；
- 对外 API 只接受 `X-User-ID`，后台 API 只接受 `X-Admin-ID`，两类身份不能互相替代；
- 资源 ID、Owner ID 或请求体中的 User ID 永远不能充当调用者身份；
- Hub Worker 不直接暴露公网，Docker 网络也只把 Gateway 作为业务入口。

Hub Worker 当前无法读取 User Worker 的账号状态。已由 Gateway 验证且未过期的 Hub User 或 Admin User JWT 在账号刚被禁用后仍可能短暂有效，该限制与现有短期访问令牌模型一致；Access JWT 主动撤销或逐请求状态查询不在本阶段范围。

Hub Worker 会为成员与邀请视图读取账号展示名，链路是 Hub → User Worker 的 `POST /api/v1/internal/hub-users/lookup`：

- 该路由只以服务绑定（Cloudflare）或容器网络（Docker）寻址，不出现在任何对外路由表与 OpenAPI 文档中；
- 它不设共享密钥，只检查请求是否带 `X-Tenant-ID`：缺失即 `401`。防护完全依赖两条不变量——Gateway 在转发前
  无条件删除 `X-Tenant-ID` 且从不注入它，以及 User Worker 不直接暴露公网；
- 响应只含 `id`、`username`、`avatar_uri`，不含邮箱等用户敏感字段，单次最多 100 个 id；
- 任一条不变量被破坏（例如 Gateway 将来开始注入租户标记），该路由必须立刻升级为共享密钥校验；
- 跨服务失败、超时或未知 id 一律降级为 `username: null`，成员与邀请列表仍返回 `200`，客户端不得因此渲染内部 ID。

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
- Owner Membership 在 Organization 创建事务中写入；Collaborator Membership 只能由邀请接受事务写入；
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
├── resourceType: organization | organization_invitation | developer_profile | task_group | delivery_request | task_node | task_node_comment | dependency_edge | delivery_request_version | delivery_request_change
├── resourceId: UUID
├── organizationId: UUID | null
├── requestId: string
├── changes: jsonb
└── createdAt: timestamptz
```

`changes` 只记录允许公开给内部运维的变更摘要，不记录凭据、令牌或完整请求头。业务变更与对应 Audit Event 必须在同一数据库事务中提交。

### 5.5 Task Group

```text
TaskGroup
├── id: UUID
├── organizationId: UUID（Hub 内部外键）
├── name: string | null
├── isDefault: boolean
├── isDeleted: boolean
├── createdAt: timestamptz
└── updatedAt: timestamptz
```

任务分组是 Organization 内的扁平列表，每个 Delivery Request 只属于一个分组。每个有效 Organization 有且只有一个有效默认分组。默认分组以 `isDefault = true` 标识，`name` 保存为 `null`；前端只根据 `isDefault` 和当前语言展示本地化名称，不从数据库读取“默认分组”文案。普通名称若存在则不能是空白字符串。

Owner 和 Collaborator 都可以创建、重命名和删除普通分组，也可以移动 Delivery Request。默认分组不能重命名、删除或转换为普通分组。删除普通分组时，Service 必须锁定目标分组和默认分组，在同一事务中将该分组内全部 Delivery Request 的 `taskGroupId` 更新为默认分组，再软删除目标分组并写入审计事件；因此数据库外键继续使用 `RESTRICT`，不承担自动迁移行为。

### 5.6 Delivery Request 与版本

```text
DeliveryRequest
├── id: UUID
├── organizationId: UUID（Hub 内部外键）
├── taskGroupId: UUID（必须属于同一 Organization）
├── title: string（trim 后 1..255，非空白）
├── description: string（最大 20000）
├── status: planning | developing | completed
├── userId: UUID（创建 Hub User 的逻辑引用）
├── currentVersionId: UUID（最近一次保存的版本）
├── publishedVersionId: UUID（对外生效的版本，创建时即指向初始版本）
├── lockVersion: non-negative integer（内容更新的乐观锁）
├── isDeleted: boolean
├── createdAt: timestamptz
└── updatedAt: timestamptz
```

图内容不落在关系列上：`hub.delivery_request_versions` 以 JSONB 保存 `task-graph-version/v1`
的完整快照与 `content_hash`，`hub.delivery_request_edit_leases` 保存浏览器编辑租约，
`hub.delivery_request_changes` 保存候选版本的审批流水（`waiting_review` /
`changes_requested` / `applied` / `withdrawn`，双确认列
`user_confirmed_version_id` 与 `admin_confirmed_version_id`）。版本、租约与 Change 的字段和
并发规则以 [Task System SDD](./sdd-task-system.md) 为准。

早期设计中的 `delivery_request_revisions` 表、`currentRevisionNumber` 与 `graphRevision` 整数
修订号从未落地，已由上述 Version/Published 双指针取代。

标题与描述独立于版本更新，`PATCH .../content` 提交 `expected_lock_version`。

状态含义：

| 状态         | 含义                               |
| ------------ | ---------------------------------- |
| `planning`   | 需求收集与任务图编排阶段（默认值） |
| `developing` | 已确认交付计划并进入开发           |
| `completed`  | 交付工作已完成                     |

数据库 CHECK 只限制状态取值，不表达状态机。Admin 通过 `PATCH /api/v1/admin/delivery-requests/{id}`
可以在三种状态之间任意切换，包括把 `completed` 重新打开；Domain 只校验目标状态合法，Service
在状态确实变化时于同一事务写入审计事件，重复设置当前状态按幂等成功处理。Hub User 没有状态
写入口。`completed` 不根据普通 Task Node 状态自动转换。

### 5.7 Task Graph

图结构（节点、边、attributes）只存在于 Version Payload 的 JSONB 中，数据库侧只维护图外状态：

```text
TaskNodeIdentity
├── id: UUID
├── deliveryRequestId: UUID（Hub 内部外键）
├── nodeRef: string（^n_[A-Z0-9]{6,61}$，请求内唯一，删除后不复用）
├── nodeType: task | summary
├── commentCount: integer（≥0）
├── createdAt / updatedAt: timestamptz

TaskNodeExecutionState
├── taskNodeId: UUID（指向 TaskNodeIdentity）
├── status: not_started | designing | implementing | completed
├── priority: low | medium | high | urgent
├── plannedStartAt: timestamptz | null
├── assigneeDeveloperProfileIds: UUID[]（最多 20 个，服务端去重并规范排序）
├── lockVersion: non-negative integer
├── createdAt / updatedAt: timestamptz
```

`hub.task_nodes`、`hub.dependency_edges` 和 `hub.task_node_developer_assignments` 已由
`000006_split_task_execution` 删除，执行态拆到与版本无关的 `task_node_execution_states`；
依赖边不再单独建表，只作为 Version Payload 中的 edge 存在。节点类型不再由关系表保存，Summary
与 Task 通过 `task_node_identities.node_type` 区分。

复合外键与结构约束的现状：边的两端同属一个 Delivery Request、禁止自环、无环、唯一有效
Summary Node、末端汇聚、每类节点允许的属性，全部由 Task Graph domain 与 Workflow Service 在
保存和发布校验（`validatePublishable`）时完成，数据库不提供递归函数、触发器或跨字段 CHECK。

Task Node 的 `title`、`description`、`estimated_minutes`、`estimate_source` 属于版本内容，
在 Version Payload 中校验（必填字段在保存时即由 `.strict()` Schema 拒绝缺失）；负责人、状态、
优先级、排期属于执行态，只经 `PATCH /api/v1/admin/delivery-requests/{id}/task-execution/nodes/{nodeRef}`
写入，需要 `expected_lock_version`，不创建 Version、不参与审批。

任务图写入不再存在 Graph Mutation 协议：编辑走「取得 Edit Lease → 保存 Version → 发起
Change → 双确认 → Apply」，CLI 走无租约的 `version-submissions`。完整流程与幂等规则见
[Graph JSON 契约](../features/graph-structure.md) 和
[N8N-like Delivery Request 工作流](./sdd-n8n-like-workflow.md)。

### 5.8 Task Node Comment

```text
TaskNodeComment
├── id: UUID
├── taskNodeId: UUID（Hub 内部外键）
├── developerProfileId: UUID（作者 Developer Profile 的 Hub 内部外键）
├── content: string（非空白）
├── isDeleted: boolean
├── createdAt: timestamptz
└── updatedAt: timestamptz
```

Task Node 评论使用扁平时间线，按 `(createdAt, id)` 正序稳定分页。评论作者是 Developer Profile；
发起创建的 Admin User 只记录在审计事件中。第一版只表达纯文本正文，不加入父评论、附件、提及或
反应。评论不嵌入 Graph Document，也不直接改变 Delivery Request 修订、状态或 DAG。普通读取排除
软删除评论；编辑和删除能力仍待后续确认。

### 5.9 Organization Invitation

```text
OrganizationInvitation
├── id: UUID
├── organizationId: UUID（Hub 内部外键，ON DELETE RESTRICT）
├── role: collaborator（唯一取值）
├── email: string | null（trim + 小写后最长 320，接受后置空）
├── tokenHash: string（SHA-256 十六进制 64 位，唯一）
├── status: pending | accepted | expired | revoked
├── invitedBy: UUID（发起人 Hub User，逻辑引用）
├── expiresAt: timestamptz（创建时 now + 7 天）
├── deliveryStatus: queued | sent | failed
├── deliveryAttempts: int
├── sentAt: timestamptz | null
├── firstOpenedAt: timestamptz | null
├── acceptedBy: UUID | null
├── createdAt: timestamptz
└── updatedAt: timestamptz
```

不变量：

- `token_hash` 全局唯一，明文 token 不落库、不进路径、不进日志；
- 同一 Organization 内 `LOWER(email)` 在 `status = 'pending'` 时唯一（部分唯一索引）；
- `accepted`、`expired`、`revoked` 是终态；`expired` 由读取路径惰性判定，本服务不引入定时任务；
- `status = 'accepted'` 必须带 `accepted_by`；`status = 'pending'` 必须带非空 `email`；
- 接受邀请与写入 Collaborator Membership 在同一事务内完成。

邀请不是访问凭证的载体之外的一切：邮箱只决定邮件送达对象，能出示 token 即可接受，因此接受后立即消费并清空
邮箱。详细设计见 [Organization 邮箱邀请设计](./sdd-organization-invitation.md)。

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

| 方法     | 内部路径                                                       | 说明                                               |
| -------- | -------------------------------------------------------------- | -------------------------------------------------- |
| `POST`   | `/api/v1/organizations`                                        | 创建 Organization；当前 Hub User 自动成为 Owner    |
| `GET`    | `/api/v1/organizations`                                        | 分页列出当前 Hub User 具有有效 Membership 的组织   |
| `GET`    | `/api/v1/organizations/{id}`                                   | Member 读取组织，同时返回当前用户角色              |
| `GET`    | `/api/v1/organizations/{id}/members`                           | Member 分页列出组织成员，可按角色筛选              |
| `PATCH`  | `/api/v1/organizations/{id}`                                   | Owner 重命名，或执行允许的暂停、恢复和归档状态转换 |
| `POST`   | `/api/v1/organizations/{id}/invitations`                       | Member 创建定向邮箱邀请                            |
| `GET`    | `/api/v1/organizations/{id}/invitations`                       | Member 分页列出邀请，可按状态筛选                  |
| `POST`   | `/api/v1/organizations/{id}/invitations/{invitationId}/resend` | Owner 或发起人作废旧邀请并重发（返回 `201`）       |
| `DELETE` | `/api/v1/organizations/{id}/invitations/{invitationId}`        | Owner 或发起人撤销邀请                             |
| `GET`    | `/api/v1/invitations?token=...`                                | 匿名预览邀请，不消费 token                         |
| `POST`   | `/api/v1/invitations/accept`                                   | 已登录 Hub User 接受邀请并成为 Collaborator        |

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

邀请相关的边界：token 由后端生成且只以摘要落库，一律经 query 或 body 传递，不进入路径；邮箱只决定送达对象，
不构成授权；邀请角色固定为 `collaborator`；24 小时滚动配额为单个发起人 20 条、单个组织 50 条，重发冷却 60 秒，
超限与冷却都以 `409` 表达。详细规则见 [Organization 邮箱邀请设计](./sdd-organization-invitation.md)。

### 6.2 Admin Organization API

| 方法     | 内部路径                           | 说明                                  |
| -------- | ---------------------------------- | ------------------------------------- |
| `GET`    | `/api/v1/admin/organizations`      | 后台分页列出全部未软删除 Organization |
| `GET`    | `/api/v1/admin/organizations/{id}` | 后台按 ID 读取未软删除 Organization   |
| `DELETE` | `/api/v1/admin/organizations/{id}` | 后台软删除 Organization               |

后台 Organization Router 与对外 Organization Router 分离，但共用同一个 Organization Service 和 Repository。Admin 查询和软删除不要求 Membership；本阶段不提供 Admin 创建、重命名或状态变更 API。

### 6.3 Hub User Developer Profile API

| 方法   | 内部路径                           | 说明                                   |
| ------ | ---------------------------------- | -------------------------------------- |
| `GET`  | `/api/v1/developer-profiles`       | 对外分页列出未软删除 Developer Profile |
| `POST` | `/api/v1/developer-profiles/batch` | 按多个 ID 批量读取 Developer Profile   |
| `GET`  | `/api/v1/developer-profiles/{id}`  | 对外按 ID 读取 Developer Profile       |

Developer Profile 只是展示实体；Hub User 读取它不会获得任何 Admin、Organization 或任务权限。

### 6.4 Admin Developer Profile API

| 方法     | 内部路径                                       | 说明                       |
| -------- | ---------------------------------------------- | -------------------------- |
| `POST`   | `/api/v1/admin/developer-profiles`             | 创建 Developer Profile     |
| `GET`    | `/api/v1/admin/developer-profiles`             | 分页列出 Developer Profile |
| `GET`    | `/api/v1/admin/developer-profiles/{id}`        | 按 ID 读取                 |
| `PATCH`  | `/api/v1/admin/developer-profiles/{id}`        | 修改一个或多个展示字段     |
| `DELETE` | `/api/v1/admin/developer-profiles/{id}`        | 软删除 Developer Profile   |
| `POST`   | `/api/v1/admin/developer-profiles/avatar`      | 上传头像图片，不修改资料   |
| `PATCH`  | `/api/v1/admin/developer-profiles/{id}/avatar` | 验证并设置头像 path        |

### 6.5 Hub User 任务系统 API

以下是当前实现的对外路由；已删除的 `revisions`、Graph Mutation 等历史接口见
[N8N-like Delivery Request 工作流](./sdd-n8n-like-workflow.md) 与
[Task Graph 契约](../features/graph-structure.md)。

| 方法                  | 内部路径                                                             | 说明                                         |
| --------------------- | -------------------------------------------------------------------- | -------------------------------------------- |
| `GET` / `POST`        | `/api/v1/organizations/{id}/task-groups`                             | Member 列出或创建普通任务分组                |
| `PATCH`/`DELETE`      | `/api/v1/task-groups/{id}`                                           | Member 重命名或删除普通分组                  |
| `GET` / `POST`        | `/api/v1/organizations/{id}/delivery-requests`                       | Member 分页列出或创建 Delivery Request       |
| `GET`                 | `/api/v1/delivery-requests/{id}`                                     | Member 读取当前快照                          |
| `PATCH`               | `/api/v1/delivery-requests/{id}/content`                             | 修改标题与描述，提交 `expected_lock_version` |
| `PUT`                 | `/api/v1/delivery-requests/{id}/task-group`                          | Member 移动 Delivery Request                 |
| `GET`                 | `/api/v1/delivery-requests/{id}/workspace`                           | 读取 Current/Published 与在途 Change         |
| `POST`/`PUT`/`DELETE` | `/api/v1/delivery-requests/{id}/edit-lease`                          | 获取、心跳续约、释放 Graph Edit Lease        |
| `POST` / `GET`        | `/api/v1/delivery-requests/{id}/versions`                            | 保存快照（需 Lease）或列出版本               |
| `GET`                 | `/api/v1/delivery-requests/{id}/versions/{versionId}`                | 读取指定版本                                 |
| `POST`                | `/api/v1/delivery-requests/{id}/versions/{versionId}/restore`        | 以历史版本生成新候选                         |
| `GET`                 | `/api/v1/delivery-requests/{id}/version-diff`                        | 两个版本的结构差异                           |
| `POST` / `GET`        | `/api/v1/delivery-requests/{id}/changes`                             | 提交审批或列出 Change                        |
| `GET`                 | `/api/v1/delivery-requests/{id}/changes/{changeId}`                  | 读取单个 Change                              |
| `POST`                | `/api/v1/delivery-requests/{id}/changes/{changeId}/commands`         | 用户确认、要求修改或撤回                     |
| `GET`                 | `/api/v1/delivery-requests/{id}/task-graph`                          | 读取 Published 的 `graph-document/v3`        |
| `GET`                 | `/api/v1/delivery-requests/{id}/task-execution`                      | 读取跨版本共享的执行态                       |
| `GET`                 | `/api/v1/delivery-requests/{id}/task-graph/nodes/{nodeRef}/comments` | Member 分页读取节点评论（只读）              |
| `GET`                 | `/api/v1/delivery-requests/{id}/context`                             | CLI 离线分析上下文                           |
| `POST`                | `/api/v1/delivery-requests/{id}/version-submissions`                 | CLI 无 Lease 提交新版本                      |

Task Node 的数据库 UUID 不出现在 Graph JSON 或评论路由中；图外资源通过所属 Delivery Request 和服务端生成的 `nodeRef` 定位。User 侧不提供评论创建接口。

### 6.6 Admin User 任务系统 API

Admin 与 User 共用同一组工作流路由，路径只差 `/api/v1/admin` 前缀（workspace、edit-lease、
versions、versions/{id}、versions/{id}/restore、version-diff、changes、changes/{id}、
changes/{id}/commands、task-graph、task-execution），另有 Admin 专属：

| 方法           | 内部路径                                                                   | 说明                                                               |
| -------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `GET`          | `/api/v1/admin/delivery-requests`                                          | 后台分页列出全部 Delivery Request，支持按任务 ID、用户 ID 精确筛选 |
| `GET`          | `/api/v1/admin/delivery-requests/{id}`                                     | 后台读取当前快照                                                   |
| `PATCH`        | `/api/v1/admin/delivery-requests/{id}`                                     | 后台在 `planning` / `developing` / `completed` 之间变更状态        |
| `PATCH`        | `/api/v1/admin/delivery-requests/{id}/content`                             | 后台修改标题与描述                                                 |
| `GET`          | `/api/v1/admin/delivery-requests/{id}/task-execution`                      | 后台读取执行态                                                     |
| `PATCH`        | `/api/v1/admin/delivery-requests/{id}/task-execution/nodes/{nodeRef}`      | 后台更新状态、优先级、排期与负责人                                 |
| `GET` / `POST` | `/api/v1/admin/delivery-requests/{id}/task-graph/nodes/{nodeRef}/comments` | 后台读取评论，或代表 Developer Profile 创建评论                    |

Admin 没有离线 `context` / `version-submissions` 入口，写入必须取得 Edit Lease。历史设计中的
`delivery-requests/{id}/revisions`、`task-graph/mutation-previews`、`task-graph/mutations` 及其
`base_revision`、`graphRevision` 语义均无实现，请求会落到 404。

Agent 内部链路另有一组 `/internal/v1/delivery-requests/{id}/workspace` 与
`.../versions`，使用 `X-Internal-API-Key` 而非 JWT，见
[N8N-like Delivery Request 工作流](./sdd-n8n-like-workflow.md)。

### 6.7 软删除 API 约定

当前开放 Organization 后台删除和普通任务分组删除。所有删除路由均遵循：

- HTTP 可以使用 `DELETE` 表达删除意图，但持久化只能设置 `is_deleted = TRUE`；
- 重复删除应保持幂等，不物理删除行；
- 普通查询不得返回已软删除记录；
- 是否提供恢复接口必须按资源单独审批；
- 历史审计和仍被引用的数据不得因软删除丢失。

### 6.8 运维 API

| 方法  | 路径             | 说明                   |
| ----- | ---------------- | ---------------------- |
| `GET` | `/healthz`       | 进程存活，不访问数据库 |
| `GET` | `/readyz`        | 检查数据库连接         |
| `GET` | `/api/v1/health` | 服务状态兼容接口       |

### 6.9 错误码

| 错误码   | HTTP | 含义                                              |
| -------- | ---- | ------------------------------------------------- |
| `420001` | 400  | 请求格式、字段、分页参数或状态值不合法            |
| `420002` | 401  | 缺少或无法识别当前接口要求的可信身份              |
| `420003` | 403  | 已认证身份类型或 Organization 角色无权执行该操作  |
| `420004` | 404  | 资源不存在，或 Hub User 不具有目标组织 Membership |
| `420005` | 409  | 状态转换非法或唯一约束冲突                        |
| `420006` | 400  | 头像对象不存在                                    |
| `420007` | 503  | 头像存储暂时不可用                                |
| `422001` | 400  | 邀请邮箱格式或长度不合法                          |
| `422002` | 409  | 邀请超出 24 小时滚动配额                          |
| `422003` | 409  | 邀请已过期、已消费或已撤销，不可接受              |
| `422004` | 409  | 接受者已是组织成员，邀请同时转为 `revoked`        |
| `422005` | 409  | 距上一次邀请投递不足冷却时间                      |
| `421001` | 400  | 任务系统请求字段不合法                            |
| `421002` | 401  | 任务系统接口缺少可信身份                          |
| `421003` | 403  | 当前身份类型无权执行任务操作                      |
| `421004` | 404  | 任务资源不存在或 Hub User 不是目标组织成员        |
| `421005` | 409  | 分组、修订或任务资源冲突                          |
| `500000` | 500  | 未处理的服务错误                                  |
| `500000` | 503  | 数据库等依赖不可用                                |

Graph 错误在统一响应的 `code` 字段使用稳定字符串，例如 `GRAPH_REVISION_CONFLICT`、`GRAPH_MUTATION_ID_CONFLICT`、`GRAPH_INVALID` 和 `GRAPH_NODE_HAS_EDGES`；定位到具体 operation 时同时返回 JSON Pointer `path` 和结构化 `details`。其他参数校验、领域错误和数据库唯一约束映射为稳定数字错误码，不能把 SQL 错误内容返回给客户端。

## 7. 权限矩阵

| 操作                          | 匿名 | Hub User Owner   | Hub User Collaborator | Hub User（非成员） | Admin User                   |
| ----------------------------- | ---- | ---------------- | --------------------- | ------------------ | ---------------------------- |
| 创建 Organization             | 否   | 是               | 是                    | 是                 | 否                           |
| 列出 Organization             | 否   | 仅自己的成员组织 | 仅自己的成员组织      | 空列表             | 后台读取全部                 |
| 读取指定 Organization         | 否   | 只读             | 只读                  | 404                | 后台只读                     |
| 重命名/变更 Organization 状态 | 否   | 是               | 否                    | 404                | 否                           |
| 删除 Organization             | 否   | 否               | 否                    | 404                | 后台软删除                   |
| 管理 Membership               | 否   | 读成员列表       | 读成员列表            | 404                | 无对外 API                   |
| 创建/列出邮箱邀请             | 否   | 是               | 是                    | 404                | 否                           |
| 重发/撤销邮箱邀请             | 否   | 是               | 仅自己发出的邀请      | 404                | 否                           |
| 预览邮箱邀请                  | 是   | —                | —                     | —                  | —                            |
| 接受邮箱邀请                  | 否   | 已是成员则 409   | 已是成员则 409        | 成为 Collaborator  | 否                           |
| 管理普通任务分组              | 否   | 是               | 是                    | 404                | 否                           |
| 移动 Delivery Request 分组    | 否   | 是               | 是                    | 404                | 否                           |
| 创建/修订 Delivery Request    | 否   | 是               | 是                    | 404                | 否                           |
| 读取 Delivery Request 历史    | 否   | 是               | 是                    | 404                | 后台只读                     |
| 读取正式任务图                | 否   | 是               | 是                    | 404                | 是                           |
| 修改正式任务图                | 否   | 否               | 否                    | 404                | 是                           |
| 变更 Delivery Request 状态    | 否   | 否               | 否                    | 404                | 全部七种状态                 |
| 创建 Task Node 评论           | 否   | 否               | 否                    | 404                | 是，须指定 Developer Profile |
| 读取 Task Node 评论           | 否   | 是               | 是                    | 404                | 是                           |
| 读取 Developer Profile        | 否   | 对外只读         | 对外只读              | 对外只读           | 后台只读                     |
| 创建/修改 Developer Profile   | 否   | 否               | 否                    | 否                 | 是                           |

Controller 只负责提取可信身份、校验 HTTP 输入和转换响应；Membership 授权必须由 Service 调用 Repository 完成，不能只依赖路由前缀或客户端参数。

共享 Service 使用判别联合表示调用者，不接受来自 query/body 的 `is_admin`、`scope` 等越权开关：

```ts
type ActorContext = { type: "user"; id: string } | { type: "admin"; id: string };
```

对外 Router 只能构造 `user` Actor，后台 Router 只能构造 `admin` Actor。Organization Service 的列表用例根据 Actor 选择“Membership 范围”或“后台全量范围”；Developer Profile Service 的读用例允许两种 Actor，写用例只允许 `admin`。

## 8. 持久化与事务

SQL migration 是数据库结构的唯一事实来源，Drizzle Schema 只负责运行时类型映射。已经存在的 `000001_init-organization-model` 不原地修改。

实际 migration：

| Migration | 内容                                                                                                                             |
| --------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `000001`  | 增加 `organizations`、`organization_memberships`（含软删除与部分唯一索引）                                                       |
| `000002`  | 增加 `developer_profiles`、软删除字段、约束与稳定分页索引                                                                        |
| `000003`  | 增加 `task_groups`、`delivery_requests`、`delivery_request_versions`、`delivery_request_edit_leases`、`delivery_request_changes` |
| `000004`  | 增加 `task_nodes`、`task_node_developer_assignments`、`dependency_edges`、`task_node_comments`（早期关系表方案）                 |
| `000005`  | 增加 `audit_events` 与资源、Organization、Actor 查询索引                                                                         |
| `000006`  | 拆分执行态：新增 `task_node_identities` 与 `task_node_execution_states`，回填后删除 `000004` 的三张关系表                        |
| `000007`  | 为已保存但从未投影的 Current 版本节点补登记 `task_node_identities`                                                               |
| `000008`  | 节点评论作者列 `user_id` 改名为 `developer_profile_id`，存在历史评论时拒绝执行                                                   |
| `000009`  | 增加 `organization_invitations`、token 摘要与 pending 邮箱唯一约束、邀请分页与配额索引，并扩展审计 `resource_type` CHECK         |

`make db-migrate hub docker|dev|prod` 按上述版本号顺序应用 `migrations/hub/*.up.sql`，历史
文件不得原地修改。

关键数据库规则：

- Membership 的 `organization_id` 外键只指向 `hub.organizations`；
- 业务表外键不使用会物理删除历史数据的 `ON DELETE CASCADE`；
- Hub User ID 和 Admin User ID 不建立跨服务外键；
- 默认任务分组以 `is_default` 识别且名称为 `NULL`，显示文案由前端本地化；
- Delivery Request 的 `(organization_id, task_group_id)` 复合外键保证分组属于同一 Organization；
- Delivery Request 的当前标题/描述与 `lock_version` 由同一 Module 在单事务内更新并写审计；图内容变更只能落在新 Version 上；
- Delivery Request 保存 `current_version_id` 与 `published_version_id` 两个指针，乐观并发由 Version 的 `expected_current_version_id` 和执行态的 `expected_lock_version` 分别承担；
- 节点与边的 `ref` 稳定性由 Version Payload 与 `task_node_identities` 共同保证：`ref` 首次出现即注册永久身份，删除后不得复用，同一 `ref` 的节点类型不得改变；
- 负责人使用 `task_node_execution_states.assignee_developer_profile_ids UUID[]`（最多 20 个、服务端去重排序），不再有独立关联表；
- Task Node Comment 通过 `node_ref` 归属节点，作者是 Developer Profile，实际操作者只进入审计事件；
- DAG 无环、Summary Node 必须存在、末端汇聚和状态转换不属于数据库强制契约，由对应 domain Module 在事务中校验；
- Membership 使用独立 UUID 主键；只覆盖未删除记录的部分唯一索引分别保证成员不重复、一个 Organization 最多一个有效 Owner；
- 邀请只保存 token 的 SHA-256 摘要（全局唯一索引），明文不落库；`(organization_id, LOWER(email))` 在 `status = 'pending'` 时唯一；
- 邀请接受与 Collaborator Membership、审计事件在同一事务中提交；已有成员场景下的作废写入必须落在主事务之外，否则随异常回滚；
- 邮件投递在事务提交之后执行，投递结果用 `UPDATE ... RETURNING` 回写，失败不回滚邀请；
- 所有状态和角色使用 CHECK 约束；
- 所有时间使用 `TIMESTAMPTZ`；
- 业务 Repository 默认查询必须显式包含 `is_deleted = FALSE`；
- Organization 创建、Owner Membership 和审计事件在一个事务中提交；
- Organization/Profile 更新和审计事件在一个事务中提交；
- migration 必须能在空数据库完整 up/down，也必须能从现有 `000001` 数据安全升级。

Postgres adapter 需要提供显式事务能力；平台装配统一物理事务，各业务 Module 只接收收窄后的事务 Interface，不直接依赖 Drizzle 或 `pg`。

## 9. 代码结构

遵循仓库现有 DDD 分层约定。Hub 内的 Task System 按变化原因拆成四个并列 Module：

```text
apps/hub-worker/src/
├── module/
│   ├── health/
│   ├── organization/
│   ├── developer-profile/
│   ├── audit/
│   ├── delivery-request/     # 需求快照、版本工作流、Change 审批、离线与 Agent 入口
│   ├── task-graph/           # graph-document/v3 只读投影与 ref 解析
│   ├── task-execution/       # 跨版本共享的节点执行态
│   ├── task-discussion/      # 节点评论
│   └── shared/
└── platform/
    ├── bootstrap/
    ├── cache/                # KV：成员目录、组织访问与图版本缓存
    └── database/
```

- domain 将 Entity 与 Drizzle table 作为同一份数据契约维护，不依赖 Hono、`pg` 或 platform；
- Organization Module 内的邀请是同一聚合的成员治理用例：domain/app/service/infra/controller 各自扩展文件，不新建并列 Module；
- 同一 Module 的对外 Router 与 Admin Router 是两个文件，不能互相注册路由或共享 HTTP handler；
- Delivery Request、Task Graph 和 Task Discussion 不通过一个聚合 `TaskService` 互相调用；
- Graph Mutation Module 拥有 revision、幂等、规划、持久化顺序和审计协作；
- Task System 通过 Organization Access 和 Developer Eligibility 能力协作，不接收其他 Module 的 Repository；
- app 使用框架无关的 Zod Schema 维护请求/响应契约，并从 Schema 推导 DTO 类型；
- controller 将 app Schema 绑定到各自的 OpenAPI route，负责可信身份头和显式 Presenter；
- infra 引用 domain 数据契约，实现 PostgreSQL Adapter；platform/database 装配物理事务；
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
- Delivery Request 只能由目标 Organization Member 创建和修订，Admin User 不能代替客户写入；
- 创建时当前快照与初始修订原子提交，后续修订不会覆盖历史；
- 七种 Delivery Request 状态的合法转换、分析失败重试和待调整后的重新分析；
- Task Graph domain 拒绝环路、缺失 Summary Node 和未汇聚节点，并在校验失败时回滚整次图变更。
- 只有目标 Organization Member 可以读取 Task Node 评论；只有 Admin User 可以代表有效 Developer
  Profile 创建评论，实际 Admin Actor 写入审计。评论不会触发图结构或需求状态变化。

### 10.2 Repository 与 Schema 测试

- Drizzle 表名、列、类型与 SQL migration 一致；
- Membership 有效成员唯一、单 Owner、角色和组织外键约束；
- 软删除字段、有效记录部分唯一索引和默认查询条件；
- migration 从空库 up/down；
- migration 从只有 `000001` 且已有 Organization 的数据库升级并正确回填 Owner；
- `000006` 为已有 Organization 回填无名称默认分组，并支持完整 up/down；
- Delivery Request 状态 CHECK、修订号永久唯一、跨 Delivery Request 连边拒绝和自环拒绝；
- Task Node 评论的节点外键、非空白正文、软删除过滤和稳定分页；
- 邀请的 token 摘要唯一、pending 邮箱部分唯一索引、四态 CHECK、投递计数回写与惰性过期落库；
- 数据库允许暂存尚未通过 DAG 业务校验的结构，不包含递归 DAG trigger/function；
- 稳定分页不重复、不遗漏。

默认测试通过按用例配置的 Repository port mock 和 Service mock 隔离持久化与外部服务，不维护
通用 In-Memory Repository/Transaction，也不连接真实 Cloudflare 或 PostgreSQL。PostgreSQL
Adapter 契约和 migration 验证使用独立命令及专用测试库执行，不进入默认单元测试。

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

| 迭代 | 内容                                                                           | 完成条件                                   | 状态     |
| ---- | ------------------------------------------------------------------------------ | ------------------------------------------ | -------- |
| H0   | 审批本文，冻结当前范围、API、状态规则和错误码                                  | 用户明确批准 `sdd-hub.md`                  | 已完成   |
| H1   | 完成 Membership migration、事务能力、Organization 领域与 Repository            | up/down、回填、约束和 Repository 测试通过  | 已完成   |
| H2   | 完成 Organization 对外/后台 Router、共享 Service、后台软删除、权限和审计       | 双 Router、数据范围、软删除、事务测试通过  | 已完成   |
| H3   | 完成 Developer Profile migration、对外/后台 Router、共享 Service 和审计        | 双 Router、校验、读写权限、分页测试通过    | 已完成   |
| H4   | 更新 OpenAPI 和文档，执行全仓质量门，修复回归                                  | `pnpm check` 及 migration 集成验证通过     | 已完成   |
| H5   | 成员治理：邮箱邀请与成员列表已实现；Owner 转让/退出/成员移除待确认             | 邀请状态机、配额、权限矩阵和契约测试通过   | 部分完成 |
| H6   | 任务系统：分组、需求状态、Version/Edit Lease/Change 双确认、执行态、评论和 API | 领域、事务、API、OpenAPI 和测试通过        | 已完成   |
| H7   | 扩展客户协作流程                                                               | 评论编辑、删除和附件策略确认               | 暂缓     |
| H8   | 工时、订阅额度与 MCP                                                           | 各领域规则分别确认                         | 暂缓     |
| H9   | 本地 Agent API：显式组织上下文、任务/Version/User 审批、评论权限迁移           | Agent CLI SDD、OpenAPI、权限和并发测试通过 | 待实现   |

H1-H4 每完成一个迭代，都必须同步更新本文的状态、实际设计偏差、验证结果和迭代记录，然后再进入下一迭代。任何会改变已审批资源范围、权限模型、公开 API 或数据库不变量的事项，都要先把提案写入本文并重新请求审批。

## 12. 当前实现基线

截至 2026-10-19，Hub 基础 MVP 已实现：

- Organization、Membership、Developer Profile 和 Audit Event 的领域模型、Drizzle Schema 与 PostgreSQL Repository；
- 显式的 `PostgresHubTransaction`，以及基于 port mock 的事务编排测试；
- Organization 与 Developer Profile 各自独立的对外、后台 Router，共享对应 Service；
- Organization 的 Membership 范围、Owner 状态治理、Admin 后台全量查询与幂等软删除；
- Developer Profile 的 Hub User 只读与 Admin 后台维护；
- 所有业务写操作的事务内审计；
- Gateway 的 `/hub` 路由、JWT 验证和可信身份头转发；
- Cloudflare Worker、Docker、健康检查、OpenAPI 和 PostgreSQL 连接边界；
- Service、Schema 与 HTTP 集成测试。

任务系统已经新增 SQL migration 和对应 Drizzle Schema、domain、PostgreSQL Repository、共享事务
Service、Hub/Admin Router 与 OpenAPI。Hub User 节点评论入口只读；Admin 可以显式指定有效的 Developer
Profile 创建评论，实际 Admin User 记录在审计中。`000008_task_comment_developer_profile` 会在存在无法自动
映射的旧 Hub User 评论时中止，避免错误归属。实际工时和扩展评论能力仍未实现。

组织邮箱邀请（H5 的一部分）已经实现：`hub.organization_invitations` 表与 `000009` migration、domain 状态机与
纯函数、`InvitationService`、组织内邀请 Router 与匿名预览/接受 Router、成员列表入口，以及 port mock、HTTP
集成和真实 PostgreSQL 契约测试。`InvitationEmailSender` 端口由 `infra/resend-email-sender.ts` 实现，
`bootstrap` 与 `docker` 都经 `createResendEmailSender()` 装配：`HUB_RESEND_API_KEY`、`HUB_RESEND_FROM_EMAIL` 与
`HUB_INVITE_BASE_URL` 三项齐备时 `delivery_status` 才会落成 `sent` / `failed`，全部缺失时工厂返回 `undefined`、
邀请停在 `delivery_status = 'queued'` 由创建者复制链接分发，只配一部分则在构造 app 时抛错。正文由
`infra/invitation-email-template.ts` 渲染（英文、table 布局 + 内联样式、组织名与邀请人展示名 HTML 转义、
token 只出现在链接里）。成员与邀请视图的展示名来自用户服务的内部批量接口，经 KV 缓存装饰，跨服务不可用时降级为
`null`。
成员移除、Owner 转让和退出组织仍未实现。

## 13. 当前阶段验收标准

H4 完成时必须满足：

- 新 migration 可从空数据库和现有 `000001` 状态执行、验证并回滚；
- Hub User 可以创建和查询 Organization，创建者自动成为唯一 Owner；
- Owner 可以重命名、暂停、恢复和归档 Organization，Collaborator 只能读取；
- Admin 可以通过独立后台 Router 列出、查看和软删除 Organization，但不能代替 Hub User 创建、重命名或变更状态；
- Organization 创建必定原子地产生唯一 Owner Membership 和 Audit Event；
- Hub User 只能读取自己具有 Membership 的 Organization；
- Hub User 可以通过对外 Router 读取 Developer Profile；Admin 可以通过后台 Router 创建、搜索、读取、修改和软删除 Developer Profile；
- 每个同时面向用户和后台的资源使用两套 Router 和同一个 Service，不共享 HTTP handler；
- Organization、Membership 和 Developer Profile 具备一致的软删除数据规则，业务代码不物理删除；
- Admin 软删除 Organization 后，对外和后台普通查询均不再返回它，重复删除保持幂等，Membership 历史仍保留；
- Admin 身份不能冒充 Hub User，Hub User 身份不能调用 Admin API；
- 所有写操作与审计记录保持事务一致；
- OpenAPI、错误码和实际 HTTP 行为一致；
- `pnpm check` 通过，并记录 migration 集成验证结果；
- 本文的实施状态和迭代记录与代码一致；
- H4 已交付的业务 API 不包含任务图、任务分组或评论入口；后续新增 migration 不改变现有 API 行为。

## 14. 任务系统已确认决策与剩余条件

任务系统已确认决策、领域模型、Graph Mutation 一致性协议、数据库职责和剩余演进条件已经迁移至 [Task System SDD](./sdd-task-system.md)。Hub SDD 只保留跨领域、身份、部署、统一事务和审计层面的约束。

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
- 完成 Organization Membership、Developer Profile、Audit Event migration、PostgreSQL 事务能力和 port mock 测试；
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

- PostgreSQL 事务 adapter 继续组装 Hub 的完整 Repository 集合并保持原子性；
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

### 2026-10-19 / 任务系统数据库模型

- 明确 Delivery Request 只能由 Hub User 创建和修订，创建身份使用 User 上下文逻辑引用；
- 使用当前快照和完整修订记录支持需求追加、迭代与历史回溯；
- 确认待分析、Agent 分析中、分析失败、需求待调整、确认中、开发中和已完成七种状态；
- 默认分组不存储展示名称，前端根据 `is_default` 生成本地化文案；
- 数据库保留复合外键、禁止自环、重复边和局部唯一性，DAG 完整性改由业务层事务校验；
- 增加 Task Node Comment 表，第一版只保存 Hub User 作者、纯文本正文和软删除状态；
- 新增 `000006_add-task-graph-model` migration 并完成隔离 PostgreSQL up/down 验证；
- 文档版本更新为 0.15，任务领域、Repository、Service 和 API 仍待后续审批与实现。

### 2026-10-19 / 任务系统 API 范围确认

- Admin User 代表内部开发人员维护正式任务图；Hub User 读取任务图暂不受 Delivery Request 状态限制；
- Owner 和 Collaborator 都可以管理自定义任务分组以及移动 Delivery Request；
- 删除普通分组时，在同一事务中把其中的 Delivery Request 移入默认分组，再软删除该分组；
- Delivery Request 只能由 Admin User 手动标记为 `completed`，不要求所有普通 Task Node 已完成；
- MVP 尚未接入 Agent，Admin User 可以通过后台入口手动设置全部七种 Delivery Request 状态；
- Admin User 可以在七种状态间任意切换，包括从 `completed` 重新打开；实际变化写入审计，相同状态重复请求保持幂等；
- 文档版本更新为 0.17，具体请求响应结构仍在 H6 API 设计中收敛。

### 2026-10-19 / H6 任务系统实现

- 采用新的 Graph Document 与 Graph Mutation 契约，数据库 UUID 不暴露给图调用方；
- 为 Delivery Request 增加当前需求 revision 和图 revision，为节点和边增加不可复用的持久 `ref`；
- 增加 Graph Mutation 持久化，支持 revision 乐观锁、`mutation_id` 幂等、预览、结果查询和事务审计；
- 实现任务分组、Delivery Request、修订历史、Admin 状态管理、任务图和节点评论的数据库版 API；
- Task Graph domain 在内存最终态执行唯一 Summary Node、Summary 无出边、无环、全节点汇聚、引用和属性校验；
- 增加 PostgreSQL Repository、原子事务编排、Hub/Admin 独立 Router、OpenAPI 和基于 port mock 的 HTTP/领域测试；
- PostgreSQL 17 完成 `000006` up/down 和已有 Organization 默认分组回填验证；
- `pnpm check` 全量通过，包括格式、lint、类型检查、149 项测试、OpenAPI、五个 Worker 构建和 Docker 构建；
- 文档版本更新为 0.19，H6 完成。

### 2026-10-19 / 任务系统 Module 深化

- 新增独立 [Task System SDD](./sdd-task-system.md)，任务系统的领域和实现细节不再由 Hub 总体 SDD 作为唯一维护位置；
- 将宽 Task Module 拆成 Delivery Request、Task Graph 和 Task Discussion 三个并列 Module；
- Graph Mutation Module 接管 revision、幂等、规划、持久化顺序和审计协作；
- Task System 通过 Organization Access 和 Developer Eligibility 能力协作，不再直接接收 Organization Repository，也不再由 Task Repository 查询 Developer Profile 表；
- 保持数据库 migration、HTTP 路径、请求响应和错误码不变；
- 文档版本更新为 0.20。

### 2026-10-24 / H5 组织邮箱邀请

- 新增独立 [Organization 邮箱邀请设计](./sdd-organization-invitation.md)，承载状态机、授权矩阵、配额与 token 处理细节；
- `000009_organization_invitation` 建表并扩展审计 `resource_type` CHECK，down 迁移在存在邀请审计时拒绝执行；
- Organization Module 增加 `domain/invitation.ts`、`domain/email-delivery.ts`、`app/invitation-dto.ts`、`service/invitation-service.ts`、PostgreSQL Repository 与两个 Router（组织内邀请、匿名预览与接受）；
- 邀请角色固定 `collaborator`，token 只存 SHA-256 摘要且经 query/body 传递，接受即消费并清空邮箱；
- 24 小时滚动配额（发起人 20、组织 50）与 60 秒重发冷却统一以 `409` 表达，新增 `422001`—`422005` 错误码；
- 补齐 `GET /api/v1/organizations/{id}/members`，Owner 与 Collaborator 同等可读，支持角色筛选与 cursor 分页；
- Resend 尚未配置：`InvitationEmailSender` 端口未注入实现，邀请停在 `delivery_status = 'queued'`，入口与状态机已可用；
- 集成测试发现并修复三处实现缺陷：投递结果未回写响应、重发先查重导致自我冲突、已有成员作废被主事务回滚；
- 质量门通过：格式、Lint、TypeScript、48 个测试文件 232 项测试、OpenAPI 生成与一致性校验，以及真实 PostgreSQL 契约套件 10 项。

### 2026-10-24 / H5 邀请前端契约补齐

- 创建与重发的 201 响应改用 `CreatedOrganizationInvitationView`，一次性返回明文 `invite_token` 供邀请者复制链接；列表、预览、接受、审计与日志均不出现该字段，库内仍只存摘要；
- 成员视图增加 `username`，邀请视图增加 `invited_by_username` 与 `accepted_by_username`，客户界面从此不需要渲染内部 ID；
- Organization Module 新增 `UserDirectory` 端口、`HttpUserDirectory`（整页批量、≤100 分片、异常吞掉）与 `CachedUserDirectory`（KV + 60 秒负缓存哨兵），补名在事务之外执行；
- 依赖装配新增 `HUB_USER_SERVICE`（Cloudflare 服务绑定）与 `HUB_USER_SERVICE_URL`（Docker）以及 `HUB_USER_DIRECTORY_CACHE_TTL_SECONDS`（默认 600），不新增 secret；两者都缺时视图退化为 `username: null`；
- 配套用户服务内部批量查询路由 `POST /api/v1/internal/hub-users/lookup`，信任边界与失效条件见 §4.2；
- 质量门通过：格式、Lint、TypeScript、50 个测试文件 253 项测试、OpenAPI 生成与一致性校验，以及真实 PostgreSQL 契约套件（邀请 10 项、任务图 25 项）。

### 2026-10-25 / H6 邀请邮件 Resend 接线

- `module/organization/infra/` 新增 `resend-email-sender.ts` 与 `invitation-email-template.ts`：前者在三项配置缺一时抛错、全缺时返回 `undefined`，发送超时 5 秒并把失败收敛为 `failed`；后者做 HTML 转义、输出绝对 UTC 过期时间并拼出 `{origin}/invite?token=...`；
- `InvitationEmailSender` 端口由 `createResendEmailSender()` 在 `platform/bootstrap/app.ts` 与 `src/docker.ts` 两侧装配，`InvitationService` 第 4 参正式注入；
- 邮件正文的邀请人姓名经 `UserDirectory` 读取 `invitedByName`，跨服务取名不进入邀请事务；
- 配置新增 `RESEND_API_KEY`（Cloudflare 侧 secret 名为 `HUB_RESEND_API_KEY`）、`HUB_RESEND_FROM_EMAIL`、`HUB_INVITE_BASE_URL`，`compose.yaml` 负责改名注入；三项未成套出现时行为退回上一条记录的「只返回链接」；
- §2.1 能力表、§3.4 审计 `resourceType` 枚举与 §6.5/§6.6 任务系统路由表按当前代码更正：`delivery_request_revision` 从未存在，实际是 `delivery_request_version` 与 `delivery_request_change`；`revisions`、`mutation-previews`、`mutations` 已删除，补入 `content`、`context`、`version-submissions`、`versions`、`changes`、`task-execution` 等现存路由；
- §9 代码结构补齐 `task-execution` Module 与 `platform/cache`，Task System 由三个并列 Module 增至四个。
