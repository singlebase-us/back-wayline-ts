# Task System 软件设计说明

> 状态：当前实现说明（Version / Edit Lease / Change 模型）
>
> 版本：0.2
>
> 最后更新：2026-10-25
>
> 上层设计：[Hub Worker 软件设计说明](./sdd-hub.md)
>
> 需求来源：[Wayline 工作台 PRD](../prd/prd.md)
>
> 图数据契约：[Task Graph JSON Structure](../features/graph-structure.md)、[Task Graph 协议契约](../contracts/task-graph/README.md)
>
> 演进说明：本文 0.1 描述的 Delivery Request Revision、整数 Graph Revision、Graph Mutation 与
> Admin 私有 Draft 的运行时代码已全部删除，只在 §11 保留一段历史概述。当前工作流的业务叙述另见
> [N8N-like Delivery Request 工作流](./sdd-n8n-like-workflow.md)。

## 1. 目标

Task System 承载客户交付需求、正式任务图以及围绕任务节点的协作。设计目标是：

- 需求内容（标题/描述）与任务图内容分离：前者用乐观锁直改，后者只能落成新的不可变 Version；
- 任务图的每次变更是一个完整快照，可回溯、可比较、可恢复，不做增量 Patch；
- 图的正式发布必须经过 User 与 Admin 双确认，且发布时的校验强度高于保存；
- 节点执行态（状态、优先级、排期、负责人）与图版本解耦，改执行态不产生新版本、不参与审批；
- 数据库只承担结构约束，DAG 完整性和业务规则全部在 domain/service 的事务内完成；
- Task System 通过语义化端口与 Organization、Developer Profile、Audit 协作，不直接依赖其他
  Module 的 Repository。

## 2. 范围与非目标

### 2.1 当前范围

- Task Group 创建、列出、重命名、删除，以及删除时把需求迁回默认分组；
- Delivery Request 创建、分页列出、读取、移动分组、标题与描述更新、Admin 状态变更；
- Version 保存（需 Edit Lease）、列出、读取、差异比较、历史恢复；
- Edit Lease 的获取、续期、释放；
- Change 的发起、列出、读取，以及确认、要求修改、替换候选、撤回四种命令；
- 双确认通过后自动发布 Candidate，并把 `planning` 推进为 `developing`；
- Task Graph 只读投影（`graph-document/v3`）与节点身份登记；
- Task Node 执行态读取与 Admin 更新；
- 节点评论的读取（User/Admin/CLI）与 Admin 代 Developer Profile 创建；
- User CLI 的离线上下文读取与无租约版本提交；
- Agent 内部的上下文读取与带 `source_agent_analysis_id` 的幂等版本保存；
- 所有写入与 Audit Event 同事务提交。

### 2.2 当前不提供

- AI/Agent 自动状态流转（状态只有 Admin 一个手动写入口）；
- 评论编辑、删除、回复树、附件、提及，以及 User 侧评论创建；
- Admin 离线提交入口（Admin 写入必须持有 Edit Lease）；
- 图的局部并发合并：同一时间整张图只有一个持有租约的编辑者；
- 实际工时统计、订阅、额度、通知和前端页面。

## 3. 领域语言

| 术语               | 含义                                                                     |
| ------------------ | ------------------------------------------------------------------------ |
| Delivery Request   | 客户提交的交付需求，保存当前标题、描述、状态与两个版本指针               |
| Version            | 任务图的不可变完整快照，`task-graph-version/v1` JSONB，带 `content_hash` |
| Current Version    | 最近一次保存的 Version，`current_version_id`，可能尚未发布               |
| Published Version  | 对外生效的 Version，`published_version_id`，Graph 投影的唯一读取源       |
| Edit Lease         | 60 秒的编辑独占租约，按 Delivery Request 唯一                            |
| Change             | 从 Published 到 Candidate 的审批流水，双确认后 `applied`                 |
| Task Node Identity | 节点 `ref` 的永久身份登记表，与版本无关，承载评论计数                    |
| Execution State    | 节点执行态（状态/优先级/排期/负责人），按节点身份存储                    |
| Task Node Comment  | 挂在 `nodeRef` 上的扁平评论时间线，作者是 Developer Profile              |

Delivery Request 不等同于任务或工单，也不等同于已经确认的 Task Graph。Version 不等同于
Published：允许存在尚未发布、甚至永远不会发布的自动保存快照。

## 4. Module 划分

Task System 按变化原因拆成四个并列 Module，全部位于 `apps/hub-worker/src/module/`：

```text
delivery-request/
├── app/dto.ts                          分组、需求、内容更新契约
├── app/workflow-dto.ts                 保存版本、租约、Change 与命令契约
├── domain/delivery-request.ts          聚合、Task Group、状态枚举
├── domain/version-payload.ts           task-graph-version/v1 Schema、规范化、发布校验
├── domain/workflow.ts                  Version / Change / EditLease 实体
├── domain/repository.ts                需求与分组持久化端口
├── domain/workflow-store.ts            工作流持久化端口
├── infra/postgres-delivery-request-repository.ts
├── infra/postgres-workflow-store.ts
├── infra/cached-workflow-store.ts      KV 缓存 Published 载荷
├── service/delivery-request-service.ts
├── service/delivery-request-context-query.ts
├── service/workflow-service.ts
└── controller/
    ├── delivery-request-router.ts / admin-delivery-request-router.ts
    ├── delivery-request-http.ts
    ├── workflow-router.ts              同一 factory 按 ActorType 生成 User 与 Admin 两组路由
    ├── offline-workflow-router.ts      CLI 的 context 与 version-submissions
    └── agent-workflow-router.ts        /internal/v1 的 Agent 入口

task-graph/
├── app/dto.ts                          graph-document/v3 读取投影
├── domain/ref.ts                       n_ / e_ 引用格式
├── service/task-graph-service.ts       Published → Graph Document 投影
└── controller/task-graph-router.ts / admin-task-graph-router.ts

task-execution/
├── domain/task-execution.ts + store.ts + error.ts
├── infra/postgres-task-execution-store.ts
├── service/task-execution-service.ts
└── controller/task-execution-router.ts / admin-task-execution-router.ts

task-discussion/
├── domain/task-node-comment.ts + store.ts + error.ts
├── infra/postgres-task-discussion-store.ts
├── service/task-discussion-service.ts
└── controller/task-discussion-router.ts / admin-task-discussion-router.ts
```

每个顶层目录本身是一个业务 Module。`app/` 只放 API 输入输出契约和 DTO；用例、事务与跨领域端口
编排放在 `service/`，避免把架构上的 Module 概念误映射为 `app/*-module.ts` 类。同一 Module 的对外
Router 与 Admin Router 是两个文件，不能互相注册路由或共享 HTTP handler。

### 4.1 Delivery Request Module

拥有 Task Group、Delivery Request 聚合、Version、Edit Lease 与 Change，以及内容更新和状态变更的
事务规则。

Task Group 与 Delivery Request 保持在同一 Module，因为删除分组、锁定默认分组和迁移需求是一个原子
业务操作；为表面上的 CRUD 对称性单独建 Module 只会暴露更多事务顺序。版本工作流与聚合放在一起也是
同一理由：保存版本、发起审批、发布都必须先锁定同一个 Delivery Request 行。

### 4.2 Task Graph Module

只做读取投影，不拥有写路径：解析 `nodeRef`、把 Published 载荷投影成 `graph-document/v3`、附加
`metadata.comment_count`。这是 Task System 中的 deep Module——调用方不了解 Version JSONB 的内部
结构，也不读节点表、边表或 SQL 写入顺序。

图规则的落点在 `delivery-request/domain/version-payload.ts`：校验发生在保存与发布 Version 的事务里，
而不是投影里。

### 4.3 Task Execution Module

拥有节点身份登记与执行态。身份在版本保存时按 `ref` 首次出现登记（`registerNodes`），因此未发布
节点也能维护执行态。执行态更新不加图租约、不创建 Version、不改变 Current/Published、不参与审批；
Apply、恢复与发布旧于 Current 的 Candidate 都不写执行表。

### 4.4 Task Discussion Module

不拥有 Task Node。其持久化 Adapter 通过 `(deliveryRequestId, nodeRef)` 定位节点身份，只向应用层
返回评论所需的 `taskNodeId` 和 `organizationId`。评论正文不进 Graph，评论变化不改变 Version、
状态或执行态。

## 5. Module 协作与依赖

```text
Delivery Request Module ──→ Organization Access
                      └───→ Audit Repository
                      └───→ Graph Version Cache（Hub KV）

Task Graph Module ────→ Delivery Request 的 Published 读取端口

Task Execution Module ──→ Organization Access
                     └───→ Developer Eligibility
                     └───→ Audit Repository

Task Discussion Module ──→ Organization Access
                      └───→ Audit Repository
```

### 5.1 Organization Access

Organization Module 提供 Organization 是否存在、Hub User 是否具有有效 Membership。Task System 不
接收 `OrganizationRepository`，也不知道 Membership 表的查询方式。无权限的 Hub User 与不存在资源
统一返回 404，避免泄漏资源存在性。

### 5.2 Developer Eligibility

Developer Profile Module 提供批量“是否都可分配”的能力，执行态 Adapter 不得直接查询 Developer
Profile 表。当前“可分配”只表示存在且未软删除；后续加入可用状态、组织范围或排期规则时只扩展该端口，
不修改执行态持久化 Adapter。

### 5.3 Audit 协作

每个写 Module 在自己的事务内追加 Audit Event，`resource_type` 取 `task_group`、
`delivery_request`、`delivery_request_version`、`delivery_request_change`、`task_node`、
`task_node_comment`；动作例如 `delivery_request.version_submitted`。Audit 失败时整个业务写入回滚。

## 6. 领域模型与规则

### 6.1 Task Group

```text
TaskGroup
├── id: UUID
├── organizationId: UUID
├── name: string | null
├── isDefault: boolean
├── isDeleted: boolean
├── createdAt: timestamptz
└── updatedAt: timestamptz
```

- 每个有效 Organization 有且只有一个有效默认分组，默认分组 `name = null`，显示文案由前端本地化；
- 默认分组不能重命名、删除或转换为普通分组；
- 删除普通分组时，锁定该分组与默认分组，在同一事务内把组内全部 Delivery Request 的
  `task_group_id` 改为默认分组，再软删除目标分组并写审计，因此外键继续使用 `RESTRICT`；
- 创建或移动需求时先锁定目标分组，避免与分组删除并发后引用已软删除分组；锁顺序固定为「分组在前、
  需求在后」。

### 6.2 Delivery Request

```text
DeliveryRequest
├── id: UUID
├── organizationId: UUID
├── taskGroupId: UUID（必须属于同一 Organization）
├── title: string（trim 后 1..255，非空白）
├── description: string（≤20000）
├── status: planning | developing | completed
├── userId: UUID（创建者，来自 Gateway 注入的可信 Hub User ID，请求体不能指定）
├── currentVersionId: UUID
├── publishedVersionId: UUID
├── lockVersion: integer（标题/描述与状态变更的乐观锁）
├── isDeleted: boolean
├── createdAt: timestamptz
└── updatedAt: timestamptz
```

- 只有目标 Organization Member 可以创建需求；Admin 不能代替客户创建；
- 创建时 Service 在同一事务内生成一个初始 Version，并让 Current 与 Published 同时指向它，因此两个
  指针都是 `NOT NULL`；未指定 `task_group_id` 时锁定默认分组；
- 标题与描述经 `PATCH .../content` 独立更新，提交 `expected_lock_version`，不产生 Version；
- 状态含义：`planning` 需求收集与图编排（默认值）、`developing` 已确认交付计划并进入开发、
  `completed` 交付已完成。数据库 CHECK 只限制取值，不表达状态机；
- Admin 经 `PATCH /api/v1/admin/delivery-requests/{id}` 可在三种状态间任意切换（含把
  `completed` 重新打开），重复设置当前状态按幂等成功处理、不重复写审计；`completed` 不要求其他节点
  全部完成，也不由节点状态自动进入。Hub User 与 Agent 没有状态写入口；
- Apply 发布 Candidate 时，若状态仍是 `planning`，Service 把它推进为 `developing`。

### 6.3 Version 与载荷校验

`hub.delivery_request_versions` 保存 `version_payload JSONB`、`content_hash`、可选 `name` 与
`description`、`is_autosaved`、`source_agent_analysis_id`、`created_by_type`
（`user`/`admin`/`agent`/`system`）与 `created_by_id`。载荷 Schema：

```text
task-graph-version/v1（自外向内一律 .strict()）
└── graph
    ├── nodes[]（≤2000）
    │   ├── ref: ^n_[A-Z0-9]{6,61}$
    │   ├── type: task | summary
    │   └── attributes（task）   : title ≤255 / description ≤20000
    │                             estimated_minutes int 0..2147483647 | null
    │                             estimate_source manual | ai | null
    │       attributes（summary）: title ≤255
    └── edges[]（≤10000）: ref ^e_[A-Z0-9]{6,61}$ + source + target
```

保存路径只做 `canonicalPayload()` 加上述 Schema：字段缺失、多余键、超长、`ref` 形态非法在保存时即
被拒。引用完整性、DAG、Summary 唯一性等更严的规则延后到 `validatePublishable()`，它在发起 Change、
替换候选、Apply 三处调用：

- 恰好一个 Summary Node；
- 每个节点 `title` 非空白；task 节点 `description` 非空白；
- `estimated_minutes` 与 `estimate_source` 必须同时为空或同时非空；
- 边的两端必须存在、禁止自环、禁止重复 `(source, target)`；
- Summary 出度为 0，每个 task 出度不为 0（末端节点直接汇聚到 Summary）；
- Kahn 拓扑排序必须覆盖全部节点，即整图无环——有限 DAG 且唯一汇点，等价于所有节点可达 Summary。

历史遗留的 `delivery-request-version/v1` 载荷（内含 `request.title/description`）在读入时由
`normalizeVersionPayload()` 归一化为当前 Schema，只保留 `graph` 部分。

并发与幂等：

- 浏览器与 Admin 保存要求有效 Edit Lease 与 `expected_current_version_id`，Current 不匹配返回 409；
- Agent 保存不取租约，但必须携带 `source_agent_analysis_id`；同一 analysis 且 `content_hash`、
  创建者都相同时重放首次 Version（重试绝不把 Current 回退），任一不同则 409；载荷缺少该字段按
  非法输入拒绝，非 Agent 携带该字段按 forbidden 拒绝；
- `restore` 以历史版本内容生成一个新 Version 并设为 Current，同样需要租约；
- 保存时按 `ref` 首次出现登记节点身份，未发布节点因此也能挂执行态与评论。

### 6.4 Edit Lease

```text
delivery_request_edit_leases
├── delivery_request_id: UUID PRIMARY KEY
├── editor_type: user | admin | agent
├── editor_id: UUID
├── lease_token: UUID UNIQUE
├── expires_at: timestamptz
└── acquired_at / updated_at: timestamptz
```

- 一张图同时只有一个租约行，被他人持有且未过期时获取返回 409；
- TTL 固定 60 秒，`PUT` 续期、`DELETE` 释放；
- 过期租约不主动清理，由下一次获取覆盖；`expires_at` 建索引便于运维排查。

### 6.5 Change 与双确认

```text
delivery_request_changes
├── baseline_version_id（发起时的 Published）
├── candidate_version_id
├── status: waiting_review | changes_requested | applied | withdrawn
├── user_confirmed_version_id / user_confirmed_at
├── admin_confirmed_version_id / admin_confirmed_by / admin_confirmed_at
├── feedback: text | null
├── lock_version: integer（命令的乐观锁）
├── applied_at / withdrawn_at
└── created_by_type / created_by_id / updated_by_type / updated_by_id
```

- 发起条件：`expected_published_version_id` 与当前 Published 一致、该需求没有在途 Change、
  Candidate 通过 `validatePublishable()` 且不等于 Published；`baseline` 固定取 Published；
- 四种命令 `confirm` / `request_changes` / `replace_candidate` / `withdraw` 都带
  `expected_lock_version`；
- `confirm` 必须提供 `candidate_version_id` 且等于 Change 当前候选，否则 409；User 调用写
  `user_confirmed_*`，Admin 调用写 `admin_confirmed_*` 并记录 `admin_confirmed_by`；
- 两侧确认列都等于当前 Candidate 时自动 Apply：再校验 Published 仍等于 `baseline`、重跑
  `validatePublishable()`，然后 Published 指向 Candidate、需求 `lock_version + 1`、Change 状态
  `applied` 并写 `applied_at`；
- `request_changes` 与 `replace_candidate` 都清空双方确认列；替换候选要求新版本既不等于 Published
  也不等于当前候选，替换后状态回到 `waiting_review`；`withdraw` 只由发起人执行，其他 Actor forbidden；
- 不引入独立状态机表，状态全部由上述列与命令在单事务内决定。

### 6.6 节点身份与执行态

```text
task_node_identities
├── id: UUID
├── delivery_request_id + node_ref（^n_[A-Z0-9]{6,61}$，需求内唯一，永久不复用）
├── node_type: task | summary
├── comment_count: integer（≥0）
└── created_at / updated_at

task_node_execution_states
├── task_node_id: UUID PRIMARY KEY（指向身份表）
├── status: not_started | designing | implementing | completed
├── priority: low | medium | high | urgent
├── planned_start_at: timestamptz | null
├── assignee_developer_profile_ids: UUID[]（≤20，服务端去重并规范排序）
├── lock_version: integer
└── created_at / updated_at
```

- `ref` 跨所有 Version 稳定，同一 `ref` 的节点类型不得改变；
- 执行态更新只经 `PATCH /api/v1/admin/delivery-requests/{id}/task-execution/nodes/{nodeRef}`，
  必须带 `expected_lock_version`，可改 `status`、`priority`、`planned_start_at`、
  `assignee_developer_profile_ids`；
- 负责人以 `UUID[]` 保存，不再有独立关联表；清空负责人提交空数组；
- Graph Document 的 attributes 与执行态互不覆盖：前者随 Version 走，后者随节点身份走。

### 6.7 节点评论

评论按 `(createdAt, id)` 正序稳定分页，作者是 Developer Profile，实际操作者只进入审计事件。第一版
只表达纯文本正文，不含父评论、附件、提及、反应。创建评论与递增 `comment_count` 在同一事务完成；
计数作为非版本化 metadata 出现在 Graph Document 投影里，投影只读计数字段而不扫描评论正文。User
与 CLI 只读，Admin 代表 Developer Profile 创建。编辑与删除能力仍未确认。

## 7. 三条写入链路

| 链路     | 身份来源                  | Edit Lease | 入口                                                   |
| -------- | ------------------------- | ---------- | ------------------------------------------------------ |
| 浏览器   | Gateway JWT（User/Admin） | 必须持有   | `POST .../versions` → `POST .../changes` → 命令        |
| User CLI | `azp=wayline-cli` JWT     | 不需要     | `GET .../context` + `POST .../version-submissions`     |
| Agent    | `X-Internal-API-Key`      | 不需要     | `GET /internal/v1/.../workspace` + `POST .../versions` |

CLI 的 `version-submissions` 只创建 Version 并设为 Current，同时登记节点身份，不创建 Change；审批
仍需在 `POST .../changes` 发起。Agent 不能调用 `version-submissions`（`actor.type === "agent"`
直接 forbidden），其幂等键是 `source_agent_analysis_id`。

CLI 请求经 Gateway method/path 白名单约束，且必须带 `organization_id`；Organization、Delivery
Request 归属与当前 Membership 必须一致。完整路由清单见 [Task Graph 契约](../features/graph-structure.md)、
[Hub API](./api-hub.md)、[Hub SDD §6.5/§6.6](./sdd-hub.md) 与 [CLI API](./sdd-cli-api.md)。

## 8. 数据库职责

`migrations/hub/` 中与 Task System 相关的部分：

| Migration | 内容                                                                                                                        |
| --------- | --------------------------------------------------------------------------------------------------------------------------- |
| `000003`  | `task_groups`、`delivery_requests`、`delivery_request_versions`、`delivery_request_edit_leases`、`delivery_request_changes` |
| `000004`  | 早期关系表方案：`task_nodes`、`task_node_developer_assignments`、`dependency_edges`、`task_node_comments`                   |
| `000005`  | `audit_events` 与资源、Organization、Actor 索引                                                                             |
| `000006`  | 拆分执行态：新增 `task_node_identities` 与 `task_node_execution_states`，回填后删除 `000004` 的三张关系表                   |
| `000007`  | 为已保存但从未投影的 Current 版本节点补登记身份                                                                             |
| `000008`  | 评论作者列 `user_id` 改名 `developer_profile_id`，存在历史评论时拒绝执行                                                    |

数据库负责：主键、外键与复合外键（需求与分组同 Organization、身份与评论同 Delivery Request）；枚举
取值（状态、节点类型、执行状态、优先级、审计 `resource_type`）与 `node_ref` 形态 CHECK；默认分组
唯一、`lease_token` 唯一、租约按需求主键唯一；负责人数组长度 ≤20、`comment_count ≥0`、
`lock_version ≥0`；软删除与覆盖未删除记录的部分唯一索引。

数据库不负责：DAG 无环、必须存在 Summary Node、所有节点汇聚到 Summary、禁止自环与重复边、状态机、
Admin 手动完成时检查节点状态——全部由 domain/service 在单事务内校验，不使用 PostgreSQL 递归函数或
触发器。

事务与 Adapter：平台提供同一个物理 PostgreSQL 事务，但每个 Module 只接收收窄后的事务 Interface，
例如 Delivery Request 用例收到 `organizationAccess`、`deliveryRequests`、`workflow`、
`taskExecutions`、`audits`。运行时只提供 PostgreSQL Adapter，绑定同一事务连接；不再为测试维护平行
内存事务或跨模块的大型 Hub Transaction 契约测试。

Published 版本载荷经 `infra/cached-workflow-store.ts` 写入 Hub KV，TTL 取
`HUB_GRAPH_VERSION_CACHE_TTL_SECONDS`（默认 86400）；Current、Change、执行态与评论不缓存，缓存读
失败一律回源数据库。

## 9. 测试策略

- `delivery-request/domain/version-payload.test.ts`：Schema 严格性、规范化、legacy 归一化，以及
  `validatePublishable()` 的全部分支（缺 Summary、成环、未汇聚、非法属性、非法引用、重复边）；
- `delivery-request/service/delivery-request-service.test.ts`：分组迁移、锁顺序、状态幂等，
  domain port 上使用按用例配置的 mock，不实现另一套有状态 Repository；
- `delivery-request/controller/workflow-router.test.ts`：经 bootstrap 注入替换用例层，验证身份、
  租约、乐观锁、错误映射与 Presenter；Hub User 与 Admin User 路由身份不可互换；
- `delivery-request/infra/cached-workflow-store.test.ts`：KV 命中、未命中、异常回源与 TTL；
- `task-discussion/task-discussion-service.test.ts`：分页、计数回写与授权；
- `platform/database/workflow.postgres.test.ts`：真实 PostgreSQL 下的 Version/Lease/Change 与执行态
  契约，需要 `HUB_TEST_DATABASE_URL`，库名以 `_test` 结尾，不进入默认 `pnpm test`。

Graph Document 不暴露数据库 UUID、OpenAPI 契约可读性由 `make api-check` 与上述测试共同保证。

## 10. 已确认决策与演进约束

- 图内容以完整快照 Version 存储，不提供 JSON Patch 或增量 Mutation；
- 发布必须 User 与 Admin 双确认，且发布时重新校验 Published 仍是 Change 的 baseline；
- 执行态与评论脱离版本，节点身份表是二者的唯一挂载点；
- 编辑并发用整图租约解决，不做三方合并或自动冲突解决；
- CLI 与 Agent 都不取租约，分别用 `expected_current_version_id` 和 `source_agent_analysis_id`
  承担乐观与幂等；
- Module 按变化原因拆分，读写路径可以不同（Task Graph 只读，写校验在 Delivery Request）；
- Agent 自动分析必须调用 Delivery Request Module 的状态能力，不能直接更新表；
- Developer Profile 分配规则只扩展 Developer Eligibility；评论附件、回复和提及只扩展 Task
  Discussion Module；
- 不重新建立聚合所有能力的 `TaskService` 或宽 `TaskRepository`。

## 11. 历史方案概述

0.1 版本描述的方案已在 2026-10 被整体替换，运行时代码与相关 migration 均已删除。此处只保留一段概述，
用于解释旧提交信息与其他文档中的残留术语，**不得作为新实现依据**：

- **Delivery Request Revision**：`delivery_request_revisions` 表加 `currentRevisionNumber` 整数
  版本号，每次需求变更追加完整快照、历史版本号不复用。现由 `delivery_requests` 内容列加
  `expected_lock_version` 取代，历史回溯交给 Version；
- **Graph Revision 与 Graph Mutation**：整数 `graphRevision` 乐观锁；Admin 提交带 `mutation_id`
  幂等键的原子操作批次（`task-graph/mutation-previews`、`task-graph/mutations`、
  `mutations/{mutationId}`），服务端分配持久 `ref`，Store 按「软删边→软删节点→改节点→建节点→建边→
  增 revision→存请求与结果」的顺序持久化。现由 Version + Edit Lease + Change 取代，`ref` 改由请求方
  提供、服务端只登记身份；
- **Admin 私有 Draft**：5 个 `task-graph/draft*` 路由与 `task_graph_drafts` 表（以
  `delivery_request_id` 为主键，每图最多一份草稿）。相关 migration
  `000006_add-task-graph-model`、`000009_add-task-graph-draft`、`000010_add-task-node-comment-count`、
  `000011_add-task-node-developer-assignments` 只存在于 `tmp/sql-backup-20261021-172526/` 的历史
  备份，当前 `migrations/hub/` 链中没有这些文件；
- **七种需求状态**：`pending_analysis`、`agent_analyzing`、`analysis_failed`、`needs_revision`、
  `confirming` 从未落地，现存 `planning` / `developing` / `completed` 三种；
- **关系表任务图**：`task_nodes`、`dependency_edges`、`task_node_developer_assignments` 由
  `000006_split_task_execution` 删除。

上述旧接口现在一律返回 404，不要在新实现中恢复它们。

## 12. 迭代记录

### 2026-10-19 / 数据库驱动 MVP

- 建立 Task Group、Delivery Request、Revision、Task Node、Dependency Edge、Graph Mutation 和
  Task Node Comment；
- 实现 Hub/Admin API、OpenAPI、PostgreSQL Adapter 和测试用 port mock。

### 2026-10-19 / Module 深化

- 将宽 `TaskService` 拆成 Delivery Request、Task Graph 和 Task Discussion 三个并列 Module；
- 用 Organization Access 替代 Task System 对 `OrganizationRepository` 的直接依赖；
- 用 Developer Eligibility 替代 Task Repository 对 Developer Profile 表的查询。

### 2026-10-21 / 版本工作流替换

- 以 Version / Edit Lease / Change 取代 Revision 与 Graph Mutation，删除 Draft 与 Mutation 代码；
- `000006_split_task_execution` 把执行态拆到 `task_node_identities` 与
  `task_node_execution_states`，删除三张图关系表，新增 Task Execution Module。

### 2026-10-25 / 文档与代码对齐

- 本文按当前实现重写，旧方案压缩为 §11 概述；
- 补充 `000007`、`000008` 迁移、KV Published 缓存、CLI 与 Agent 链路，以及
  `validatePublishable()` 的三处调用点。
