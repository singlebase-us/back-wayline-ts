# Task System 软件设计说明

> 状态：当前实现说明（Version / Edit Lease / Change 模型）
>
> 版本：1.0
>
> 最后更新：2026-10-25
>
> 上层设计：[Hub Worker 软件设计说明](./sdd-hub.md)
>
> 需求来源：[Wayline 工作台 PRD](../prd/prd.md)
>
> 图数据契约：[Task Graph JSON Structure](../features/graph-structure.md)、[Task Graph 协议契约](../contracts/task-graph/README.md)
>
> **Task Graph 协议：**[`graph-document/v3`](../contracts/task-graph/graph-document.v3.schema.json) 与
> [`task-graph-version/v1`](../contracts/task-graph/task-graph-version.v1.schema.json) 是 Hub、前端、Skill 和
> CLI 的权威通信契约。消费规则、语义约束和升级策略见 [Task Graph 协议契约](../contracts/task-graph/README.md)。
>
> **Agent 运行边界：**AI Worker 已废弃且当前不使用。第一版 Agent 在客户本地运行，通过 Skill + CLI 和
> 用户委托凭证访问 Hub；鉴权设计见 [Agent CLI 接入与鉴权](./sdd-agent-cli-auth.md)，具体路由、Service
> 与 DTO 复用规则见 [Hub CLI API](./sdd-cli-api.md)。
>
> 本文合并了原「N8N-like Delivery Request 版本与审批工作流」与旧版 Task System SDD：工作流模型即
> Task System 的当前模型，不再分属两篇。旧方案（Revision、Graph Revision、Graph Mutation、Admin 私有
> Draft）只在 §14 保留一段历史概述。

## 1. 目标与设计结论

Task System 承载客户交付需求、正式任务图以及围绕任务节点的协作，图模型采用类似 n8n 的单工作区版本
模型；Delivery Request 标题和描述作为当前展示文本独立维护。设计结论：

- 每个 Delivery Request 只有一个共享编辑工作区；
- 同一时间只有一个在线编辑器可以取得编辑租约；所有 CLI 基于读取到的 Current 离线生成并乐观提交，
  不参与租约；
- 每次保存任务图产生一个不可变的完整 Version，可回溯、可比较、可恢复，不做增量 Patch；
- `current_version_id` 指向最新编辑版本，`published_version_id` 指向当前正式版本，两者可以不同；
- Change 固定一个候选 Version，由 User 和 Admin 双方确认后才成为正式数据，发布时的校验强度高于保存；
- 审批期间可以继续编辑，新 Version 不会改变正在审批的 Version；
- 系统不提供 Branch、Merge、Rebase 或多工作区合并；
- 需求内容（标题/描述）与任务图内容分离：前者用乐观锁直改、不产生 Version，后者只能落成新的不可变
  Version；
- 节点执行态（状态、优先级、排期、负责人）与评论脱离版本，改执行态不产生新版本、不参与审批；
- 数据库只承担结构约束，DAG 完整性和业务规则全部在 domain/service 的事务内完成；
- Task System 通过语义化端口与 Organization、Developer Profile、Audit 协作，不直接依赖其他 Module 的
  Repository。

该模型废除此前的 Change Set、需求 Revision、图 Revision、Graph Mutation 和 User/Admin 私有草稿方案。
`delivery_requests.title` 与 `description` 是可独立修改的当前展示文本；Version 是唯一结构事实，正式图直接
读取 `published_version_id` 指向的 Payload，不再维护节点和边的 Published Projection。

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
- Version 的更新与删除接口，以及数据库层面的不可变触发器；
- 评论、Version 的自动清理或保留策略执行；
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

Delivery Request 不等同于任务或工单，也不等同于已经确认的 Task Graph。Version 不等同于 Published：
允许存在尚未发布、甚至永远不会发布的自动保存快照。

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

Developer Profile Module 提供批量"是否都可分配"的能力，执行态 Adapter 不得直接查询 Developer
Profile 表。当前"可分配"只表示存在且未软删除；后续加入可用状态、组织范围或排期规则时只扩展该端口，
不修改执行态持久化 Adapter。

### 5.3 Audit 协作

每个写 Module 在自己的事务内追加 Audit Event，`resource_type` 取 `task_group`、
`delivery_request`、`delivery_request_version`、`delivery_request_change`、`task_node`、
`task_node_comment`；动作例如 `delivery_request.version_submitted` 与
`delivery_request.version_saved`。Audit 失败时整个业务写入回滚。

审计记录归因的 Actor、动作、资源和请求 ID；`hub.audit_events` 当前没有调用渠道与 CLI Session
字段。

## 6. 领域模型与数据表

```mermaid
erDiagram
    DELIVERY_REQUESTS ||--o{ DELIVERY_REQUEST_VERSIONS : saves
    DELIVERY_REQUESTS ||--o| DELIVERY_REQUEST_EDIT_LEASES : locks
    DELIVERY_REQUESTS ||--o{ DELIVERY_REQUEST_CHANGES : reviews
    DELIVERY_REQUEST_VERSIONS ||--o{ DELIVERY_REQUEST_CHANGES : baseline
    DELIVERY_REQUEST_VERSIONS ||--o{ DELIVERY_REQUEST_CHANGES : candidate
    DELIVERY_REQUESTS ||--o{ TASK_NODE_IDENTITIES : registers
    TASK_NODE_IDENTITIES ||--o| TASK_NODE_EXECUTION_STATES : executes

    DELIVERY_REQUESTS {
        uuid id PK
        uuid current_version_id FK
        uuid published_version_id FK
        integer lock_version
    }

    DELIVERY_REQUEST_VERSIONS {
        uuid id PK
        uuid delivery_request_id FK
        jsonb version_payload
        bytea content_hash
        boolean is_autosaved
    }

    DELIVERY_REQUEST_CHANGES {
        uuid id PK
        uuid delivery_request_id FK
        uuid baseline_version_id FK
        uuid candidate_version_id FK
        string status
    }

    TASK_NODE_IDENTITIES {
        uuid id PK
        uuid delivery_request_id FK
        string node_ref
        string node_type
        integer comment_count
    }

    TASK_NODE_EXECUTION_STATES {
        uuid task_node_id PK
        string status
        string priority
        timestamp planned_start_at
        uuid_array assignee_developer_profile_ids
        integer lock_version
    }
```

Node Identity、Execution State 和评论跨 Version 存在。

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

工作流模型移除了早期设计的 `current_revision_number` 与 `graph_revision` 整数版本列，改为三个指针：

- `current_version_id`：最新保存的工作区 Version；
- `published_version_id`：当前正式结构 Version；
- `lock_version`：聚合命令的技术乐观锁。

规则：

- 只有目标 Organization Member 可以创建需求；Admin 不能代替客户创建；
- 创建时 Service 在同一事务内用 `gen_random_uuid()` 或应用层 UUID 生成器建立只含空图的初始
  Version，并让 Current 与 Published 同时指向它，因此两个指针都是 `NOT NULL`；两个 Version 外键
  采用延迟校验，以支持先插入 Delivery Request、再插入初始 Version；未指定 `task_group_id` 时锁定
  默认分组；
- 初始 Version 表示尚未规划的初始状态；此后所有 Change Candidate 必须通过完整 DAG 校验；
- 标题与描述经 `PATCH .../content` 独立更新，提交 `expected_lock_version`，不产生 Version；
- 状态含义：`planning` 需求收集与图编排（默认值）、`developing` 已确认交付计划并进入开发、
  `completed` 交付已完成。数据库 CHECK 只限制取值，不表达状态机；
- Admin 经 `PATCH /api/v1/admin/delivery-requests/{id}` 可在三种状态间任意切换（含把
  `completed` 重新打开），重复设置当前状态按幂等成功处理、不重复写审计；`completed` 不要求其他节点
  全部完成，也不由节点状态自动进入。Hub User 与 Agent 没有状态写入口；
- Apply 发布 Candidate 时，若状态仍是 `planning`，Service 把它推进为 `developing`，不会把已经完成的
  需求重新打开。

### 6.3 Version 与载荷校验

`hub.delivery_request_versions` 保存不可变的任务图版本快照。

| 字段                       | 说明                                          |
| -------------------------- | --------------------------------------------- |
| `id`                       | Version ID                                    |
| `delivery_request_id`      | 所属 Delivery Request                         |
| `version_payload`          | `task-graph-version/v1` 完整快照              |
| `content_hash`             | 规范化 Payload 的 SHA-256                     |
| `name` / `description`     | 人工命名和版本说明                            |
| `is_autosaved`             | 是否由自动保存产生                            |
| `source_agent_analysis_id` | 旧 AI Worker 来源字段；待独立变更移除         |
| `created_by_type/id`       | 版本创建者（`user`/`admin`/`agent`/`system`） |
| `created_at`               | 创建时间                                      |

载荷 Schema：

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

示例：

```json
{
  "schema_version": "task-graph-version/v1",
  "graph": {
    "nodes": [
      {
        "ref": "n_LOGIN01",
        "type": "task",
        "attributes": {
          "title": "实现登录接口",
          "description": "校验邮箱和密码",
          "estimated_minutes": 480,
          "estimate_source": "manual"
        }
      }
    ],
    "edges": []
  }
}
```

Version 包含：Task Node 的稳定 `ref`、类型、标题和描述；预计工时和估算来源；Dependency Edge 的稳定
`ref` 和两个端点。

Version 不包含：Delivery Request 标题和需求描述；任务执行状态；内部优先级；负责人；计划开始时间；
评论和评论计数；实际工时及其他执行数据。管理员可以通过独立 API 直接维护这些执行字段，发布 Version
不访问执行表，因此不会重置执行进度。

Version Payload 在计算 SHA-256 前必须规范化：对象键稳定、节点按 `ref` 排序、边按 `ref` 排序，
`canonicalPayload()` 还会拒绝同一 `ref` 重复出现。数据库保存结果，不在约束中重复实现 JSON Schema 和
DAG 规则。

Version 创建后不更新；恢复历史版本时复制旧 Payload 创建新 Version，而不是把 `current_version_id`
移回旧记录。

新写入只接受 `task-graph-version/v1`。读取历史 `delivery-request-version/v1`（内含
`request.title/description`）时，`normalizeVersionPayload()` 丢弃旧的 `request` 展示字段，归一化为纯图
快照并重算返回的内容 hash，确保历史 Diff、恢复和旧 Agent 幂等重试继续工作；该归一化只出现在
`infra/postgres-workflow-store.ts` 的读取路径。

保存即拒绝与发布才校验：

- 保存时 `versionPayloadSchema` 已经生效：`schema_version` 必须是 `task-graph-version/v1`，节点和边
  只允许契约声明的字段，`ref` 形态与数量上限受检，普通节点必须同时携带 `title`、`description`、
  `estimated_minutes`、`estimate_source` 四个键（后两者可以为 `null`），Summary 节点只允许 `title`。
  自动保存因此允许记录尚未完成的中间状态，例如暂时缺少 Summary Node 或没有连完所有边；
- 留到 Version 被固定为 Change Candidate 时才校验的是语义规则，由 `validatePublishable()` 在发起
  Change、替换候选、Apply 三处调用：
  - 恰好一个 Summary Node；
  - 每个节点 `title` 非空白；task 节点 `description` 非空白；
  - `estimated_minutes` 与 `estimate_source` 必须同时为空或同时非空；
  - 边的两端必须存在、禁止自环、禁止重复 `(source, target)`；
  - Summary 出度为 0，每个 task 出度不为 0（末端节点直接汇聚到 Summary）；
  - Kahn 拓扑排序必须覆盖全部节点，即整图无环——有限 DAG 且唯一汇点，等价于所有节点可达 Summary；
- 发布事务中再次执行同一校验。无实际内容变化时，应用可以跳过创建 Version。

并发与幂等：

- 浏览器与 Admin 保存要求有效 Edit Lease 与 `expected_current_version_id`，Current 不匹配返回 409；
- 内部 Agent 入口不取租约，但必须携带 `source_agent_analysis_id`；同一 analysis 且 `content_hash`、
  创建者都相同时重放首次 Version（重试绝不把 Current 回退），任一不同则 409；载荷缺少该字段按
  非法输入拒绝，非 Agent 携带该字段按 forbidden 拒绝；
- CLI 离线提交不依赖 Analysis ID，也不维护 `Idempotency-Key` 或额外去重表，仅通过
  `expected_current_version_id` 保证不覆盖已前进的 Current；
- `restore` 以历史版本内容生成一个新 Version 并设为 Current，同样需要租约；
- 保存时按 `ref` 首次出现登记节点身份，未发布节点因此也能挂执行态与评论。

### 6.4 Edit Lease

Hub User 或管理员通过浏览器等在线编辑器持续编辑共享工作区时，使用短期排他租约。CLI 不属于在线
编辑器，User CLI 和 Admin CLI 都不使用该表。

```text
hub.delivery_request_edit_leases
├── delivery_request_id: UUID PRIMARY KEY（每个请求最多一个租约）
├── editor_type: user | admin | agent
├── editor_id: UUID（当前编辑者）
├── lease_token: UUID UNIQUE（编辑请求携带的不可猜测令牌）
├── expires_at: timestamptz
└── acquired_at / updated_at: timestamptz
```

- 一张图同时只有一个租约行，被他人持有且未过期时获取返回 409；
- TTL 固定 60 秒，使用数据库时钟；`PUT` 续期、`DELETE` 释放；
- 租约未过期时，第二个标签页即使属于同一编辑者也不能重新获取，只能凭现有 token 续租；工作区查询
  仅返回持有者和过期时间，不返回 token；
- 过期租约不主动清理，由下一次获取接管覆盖；旧在线编辑器之后的保存因令牌或
  `expected_current_version_id` 不匹配而失败；`expires_at` 建索引便于运维排查。

### 6.5 Change 与双确认

`hub.delivery_request_changes` 表示对一个不可变候选 Version 的审批请求，不保存 Graph Mutation 或
Change Payload。

```text
├── baseline_version_id（发起时的 Published，用于 Diff）
├── candidate_version_id（当前固定审批的候选版本）
├── status: waiting_review | changes_requested | applied | withdrawn
├── user_confirmed_version_id / user_confirmed_at
├── admin_confirmed_version_id / admin_confirmed_by / admin_confirmed_at
├── feedback: text | null（要求修改的意见）
├── lock_version: integer（审批命令的技术乐观锁）
├── applied_at / withdrawn_at
└── created_by_type / created_by_id / updated_by_type / updated_by_id
```

同一 Delivery Request 最多有一个开放 Change；已应用和已撤回的 Change 构成审批历史。

状态机：

```text
waiting_review
├── 双方确认同一 candidate → applied
├── 任一方要求修改 → changes_requested
└── 发起方撤回 → withdrawn

changes_requested
├── 固定新的 candidate → waiting_review
└── 发起方撤回 → withdrawn
```

规则：

- 发起条件：`expected_published_version_id` 与当前 Published 一致、该需求没有在途 Change、
  Candidate 通过 `validatePublishable()` 且不等于 Published；`baseline` 固定取 Published；
- 四种命令 `confirm` / `request_changes` / `replace_candidate` / `withdraw` 都带
  `expected_lock_version`；
- `confirm` 必须提供 `candidate_version_id` 且等于 Change 当前候选，否则 409；User 调用写
  `user_confirmed_*`，Admin 调用写 `admin_confirmed_*` 并记录 `admin_confirmed_by`；
- 两侧确认列都等于当前 Candidate 时自动 Apply：再校验 Published 仍等于 `baseline`、重跑
  `validatePublishable()`，然后 Published 指向 Candidate、需求 `lock_version + 1`、Change 状态
  `applied` 并写 `applied_at`；
- `request_changes` 与 `replace_candidate` 都清空双方确认列与确认时间；替换候选还要求新版本既不等于
  Published 也不等于当前候选、属于同一 Delivery Request、通过完整字段与 DAG 校验，并使
  `lock_version` 加一，替换后状态回到 `waiting_review`；`withdraw` 只由发起人执行，其他 Actor forbidden；
- 创建 Change 不隐式确认；User 和 Admin 都必须显式确认候选版本，Agent 提交不代表任何人确认；
- 不引入独立状态机表，状态全部由上述列与命令在单事务内决定。

Review 固定 Version，工作区可以继续前进：

```text
published_version_id = V3
candidate_version_id = V5
current_version_id   = V7
```

V7 不会悄悄改变 V5 的审批内容；需要改审 V7 时显式更新 `candidate_version_id`，并使双方对 V5 的确认
失效。因此系统不需要"过期草稿自动抛弃"，也不需要合并两份草稿。

### 6.6 节点身份与执行态

```text
hub.task_node_identities
├── id: UUID
├── delivery_request_id + node_ref（^n_[A-Z0-9]{6,61}$，需求内唯一，永久不复用）
├── node_type: task | summary
├── comment_count: integer（≥0）
└── created_at / updated_at

hub.task_node_execution_states
├── task_node_id: UUID PRIMARY KEY（指向身份表）
├── status: not_started | designing | implementing | completed
├── priority: low | medium | high | urgent
├── planned_start_at: timestamptz | null
├── assignee_developer_profile_ids: UUID[]（≤20，服务端去重并规范排序）
├── lock_version: integer
└── created_at / updated_at
```

- `ref` 跨所有 Version 稳定，同一 `ref` 的节点类型不得改变；节点不再出现在 Current 或 Published 时
  也不删除 Identity；
- Summary 不创建执行态；`comment_count` 是评论模块维护的非版本化投影；
- 执行态更新只经 `PATCH /api/v1/admin/delivery-requests/{id}/task-execution/nodes/{nodeRef}`，
  必须带 `expected_lock_version`，可改 `status`、`priority`、`planned_start_at`、
  `assignee_developer_profile_ids`，严格拒绝标题、描述、工时和图结构字段；
- 负责人以 `UUID[]` 保存，不再有独立关联表，也不建立元素级外键；清空负责人提交空数组；负责人只用于
  展示；
- Graph Document 的 attributes 与执行态互不覆盖：前者随 Version 走，后者随节点身份走。

### 6.7 节点评论

评论作者是 Developer Profile，实际操作者只进入审计事件，两者是不同概念：

- `developer_profile_id` 是非空外键，保存评论所代表的 Developer Profile；创建请求必须显式提供，
  服务端拒绝不存在或已软删除的 Developer Profile；
- 发起写入的实际 Admin User 只记录在 Audit Event 的 `actor_type`、`actor_id` 和请求上下文中；
- 评论继续位于 Version 之外，不改变 Current、Candidate、Published 或 Change；
- 按 `(createdAt, id)` 正序稳定分页；创建评论与递增 `comment_count` 在同一事务完成，计数作为非版本化
  metadata 出现在 Graph Document 投影里，投影只读计数字段而不扫描评论正文；
- User 与 CLI 只读，Admin 代表 Developer Profile 创建。第一版不提供评论编辑、删除、回复、附件或
  提及；`request_changes.feedback` 属于 Change 状态命令，不写入节点评论表。

## 7. 写入流程

### 7.1 浏览器与 Admin 在线保存

```text
获取或续租 Edit Lease
→ 读取 current_version_id
→ 编辑共享工作区
→ 保存时提交 expected_current_version_id
→ 锁定 Delivery Request
→ 校验租约和 expected current
→ 规范化并校验可保存的 Payload 结构
→ 创建不可变 Version
→ 更新 current_version_id
→ 提交
```

保存与发布的校验边界见 §6.3。同一在线编辑者的多个浏览器标签页也必须携带
`expected_current_version_id`，避免晚到请求覆盖新内容。

### 7.2 三条写入链路

| 链路     | 身份来源                  | Edit Lease | 入口                                                   |
| -------- | ------------------------- | ---------- | ------------------------------------------------------ |
| 浏览器   | Gateway JWT（User/Admin） | 必须持有   | `POST .../versions` → `POST .../changes` → 命令        |
| User CLI | `azp=wayline-cli` JWT     | 不需要     | `GET .../context` + `POST .../version-submissions`     |
| Agent    | `X-Internal-API-Key`      | 不需要     | `GET /internal/v1/.../workspace` + `POST .../versions` |

User CLI 和 Admin CLI 都不进入租约流程。CLI 读取 Current 后离线生成，并以读取到的 Version ID 作为
`expected_current_version_id` 一次性提交。服务端先锁定 Delivery Request，再比较 Current；如果 A 基于
v1 生成期间 B 已将 Current 推进到 v2，A 的提交返回 `409 current_version_conflict`，不创建 Version、
不移动 Current，也不把 A 的旧 Payload 自动变基为 v2 的后继。A 必须重新读取 v2，再由 Agent 判断
重新生成、显式合并或放弃。

CLI 的 `version-submissions` 只创建 Version 并设为 Current，同时登记节点身份，不创建 Change；审批
仍需在 `POST .../changes` 发起。内部 Agent 入口不能调用 `version-submissions`
（`actor.type === "agent"` 直接 forbidden），其幂等键是 `source_agent_analysis_id`。

CLI 请求只能访问 Hub 在接口上声明对 CLI 开放的路由，并默认携带可选前置条件 `organization_id`；Organization、Delivery
Request 归属与当前 Membership 必须一致；资源及版本必须属于该 Organization 和当前请求，非成员及
跨组织/跨请求引用返回 404。

### 7.3 发布事务

第二方确认时，在一个 Hub 数据库事务中：

```text
锁定 DeliveryRequest
→ 读取 DeliveryRequestChange
→ 校验状态和 lock_version
→ 校验双方 confirmed_version_id = candidate_version_id
→ 加载并校验 Candidate Version
→ published_version_id = candidate_version_id
→ Change.status = applied
→ 写入审计
→ 提交
```

`current_version_id` 不必等于 Candidate。发布旧于当前工作区的 Version 是合法行为，后续编辑内容仍然
保留。应用失败时整个事务回滚，Change 保持未应用。重复确认或重复 Apply 已经 `applied` 的同一
Candidate 返回原 Change 与已发布 Version，不重复修改任务图。

### 7.4 历史、Diff 与恢复

- 历史按 `(created_at, id)` 倒序读取；
- Diff 比较两个完整 Version Payload；
- Change 默认比较 `baseline_version_id` 和 `candidate_version_id`；
- 恢复旧版本会创建一个包含旧 Payload 的新 Version；
- Version 的不可变性由应用层只追加 API 和 Store 保证；不提供更新、删除 Version 的接口，也不增加
  数据库不可变触发器；
- 自动保存版本在设计上可以设置保留策略，Published、当前、审批中或人工命名的 Version 不得被保留策略
  删除；当前数据库迁移不实现自动清理，避免在核心数据模型中提前绑定保留周期。

## 8. 实现与接口

Delivery Request Module 负责 Version、Edit Lease、Change 和发布协调；Task Graph Module 从 Published
Version 组装纯结构 Graph Document；Task Execution Module 负责稳定 Identity、共享执行态及节点级并发
控制。平台将所有 Store 绑定到同一个 PostgreSQL 事务，审计失败会回滚对应命令。

工作区保存和审批发布锁定 Delivery Request；工作区、版本、审批等读取接口与 CLI `context` 不取行锁，
依赖 `expected_current_version_id` 和 `expected_lock_version` 等乐观并发控制。执行更新通过
`task_node_execution_states.lock_version` 并发控制，不取得图编辑租约，也不锁定整个请求。

User 前缀为 `/api/v1/delivery-requests/{id}`，Admin 前缀为 `/api/v1/admin/delivery-requests/{id}`，
完整路由清单见 [Hub SDD §6.5/§6.6](./sdd-hub.md)、[Hub API](./api-hub.md) 与
[Task Graph 契约](../features/graph-structure.md)。两组前缀共享同一后缀集合：

| 方法                | 后缀                                   | 行为                                                                              |
| ------------------- | -------------------------------------- | --------------------------------------------------------------------------------- |
| GET                 | `/workspace`                           | Current、Published、开放 Change 与租约持有者                                      |
| GET                 | `/context`                             | CLI 专用一致性上下文：组织、需求、Current、Published、开放 Change 与支持的 Schema |
| POST / PUT / DELETE | `/edit-lease`                          | 获取、续租、释放租约                                                              |
| POST / GET          | `/versions`                            | 保存完整快照、分页历史（列表项不含 payload）                                      |
| POST                | `/version-submissions`                 | CLI 专用无租约提交，只创建 Version 并推进 Current                                 |
| GET                 | `/versions/{versionId}`                | 不可变版本详情                                                                    |
| POST                | `/versions/{versionId}/restore`        | 复制历史快照为新的 Current                                                        |
| GET                 | `/version-diff?before=UUID&after=UUID` | 比较节点和边                                                                      |
| POST / GET          | `/changes`                             | 发起审批、分页审批历史                                                            |
| GET                 | `/changes/{changeId}`                  | 审批详情及 Baseline/Candidate Diff                                                |
| POST                | `/changes/{changeId}/commands`         | `confirm`、`request_changes`、`replace_candidate`、`withdraw`                     |

上表描述浏览器 User 与 Admin API。`/context` 与 `/version-submissions` 是例外：它们只在 User 前缀
注册（`createOfflineWorkflowRouter` 使用完整绝对路径），Admin 没有对应的离线入口。

DTO 与并发规则：

- 浏览器等在线编辑入口的 Hub User 和 Admin 保存、恢复都需要 `lease_token` 与
  `expected_current_version_id`；
- 所有 CLI Version 提交入口只接受身份上下文和 `expected_current_version_id`，不接受 `lease_token`；
  Admin CLI 必须使用独立的离线提交应用用例，不能把现有在线保存接口的 `lease_token` 简单改成可选；
- 发起审批需要 `candidate_version_id` 与 `expected_published_version_id`；审批命令需要
  `expected_lock_version`，确认必须同时携带精确的 `candidate_version_id`；并发或过期请求返回 409。

浏览器 User 可以通过 Lease 保存和恢复 Version，User API 也允许 `replace_candidate`。CLI 通过 Gateway
白名单复用 User API，使用 `expected_current_version_id` 无 Lease 提交新 Version，并可对开放 Change
执行 User 一侧的 `replace_candidate`；CLI 白名单不包含 Lease、特殊恢复接口、Organization 写入、Task
Execution 与评论写入、Membership 管理、Admin 确认或绕过双确认的直接发布。

Hub User 和管理员分别通过 `PATCH /api/v1/delivery-requests/{id}/content` 与
`PATCH /api/v1/admin/delivery-requests/{id}/content` 独立修改标题和需求描述；User CLI 复用前一个
User API，并携带 `organization_id` Query。请求都携带 `expected_lock_version`，并由 Hub 验证实时
Membership、显式 Organization 边界与 Delivery Request 归属。该操作不需要 Edit Lease，不创建 Version，
不改变 Current、Published 或正在审批的 Candidate，也不会清除任何确认；发布或恢复任务图时始终保留
Delivery Request 当时最新的标题和描述。

组织成员可查看工作区、版本和差异，提交已有版本审批、代表 User 批准或要求修改，以及撤回本人提交
的审批；撤回仅限原始提交者。`request_changes.feedback` 是审批状态命令的原因，不是评论。

正式图读取保持 `GET .../task-graph` 路径，返回纯结构 `graph-document/v3`：服务直接读取
`published_version_id` 对应的不可变 Version，并按稳定 ref 合并评论计数，不读取节点或边 Projection。

User/Admin 通过各自前缀下的 `GET .../task-execution` 读取 `task-execution-document/v1`；文档默认只
投影 Current 版本图中的节点，可选 `version_id` Query 投影任意所属版本，执行态行本身不版本化、被删
节点保留并可随 restore 重现。旧 `/task-nodes/{nodeRef}/execution` 路径已删除，现在一律返回 404。

## 9. 本地 Agent 协作边界

Agent 宿主在客户本地拥有 Conversation、模型执行和代码库上下文。Wayline 不保存 Analysis、Model
Run 或思考过程。Hub User API 通过 CLI 白名单提供 Organization 只读，以及 Task Group、Delivery
Request、工作区、Version、Change 和执行态只读能力，并接收最终 `task-graph-version/v1`。

CLI 使用当前 Hub User 明确授权的受限凭证。Agent 不是独立身份，也不是 Organization Member；Hub 将
写入归因到发起操作的 Hub User（审计 `actor_type = user`，并记录 `request_id`）。当前
`hub.audit_events` 没有调用渠道与 CLI Session 字段，`agent_cli` 渠道归因仍属未实现的设计。Agent
不建立独立分支，也不取得 Edit Lease；写入共享工作区时使用 `expected_current_version_id` 做乐观并发
校验，过期结果返回 409。Version 提交与发起审批是两个独立事务；Agent 可以代表当前 Hub User 执行
User 一侧的审批能力，但不能代表 Admin 确认。

User CLI 通过 Gateway 复用 `/hub/api/v1` User API，使用 User Worker 的浏览器设备授权和受限 CLI
Session。Gateway 验证 Access JWT 后注入可信 Hub User、client ID 和 Session ID；Hub 在接口上声明哪些
路由对 CLI 开放（默认拒绝），并继续检查实时 Organization Membership。

离线提交不依赖 Analysis ID，也不维护 `Idempotency-Key` 或额外去重表；它仅通过
`expected_current_version_id` 保证不会覆盖已经前进的 Current。若客户端因丢失响应而无法确认提交结果，
应重新读取 context，并比较 Current 的完整 Payload 或 `content_hash`，而不是盲目再次创建 Version；
重试消歧规则见 [Agent CLI 接入与鉴权](./sdd-agent-cli-auth.md)。

## 10. 旧内部接口

当前代码中的 `/internal/v1/delivery-requests/{id}`、`X-Internal-API-Key`、`HUB_AGENT_API_KEY`、固定
Agent 身份和 `source_agent_analysis_id` 属于已废弃的 AI Worker 接入方案。它们在新 CLI 链路完成回归前
暂时保留兼容，但当前产品不得调用；后续以独立变更移除，不能把内部共享密钥分发给 CLI。

## 11. 数据库职责与迁移

系统尚未上线，Hub migration 已压缩为当前最终结构，并按领域模块拆分：

| Migration                                | 模块                       | 主要数据表                                                                                                                  |
| ---------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `000001_organization`                    | Organization               | `organizations`、`organization_memberships`                                                                                 |
| `000002_developer_profile`               | Developer Profile          | `developer_profiles`                                                                                                        |
| `000003_delivery_request`                | Delivery Request 与审批    | `task_groups`、`delivery_requests`、`delivery_request_versions`、`delivery_request_edit_leases`、`delivery_request_changes` |
| `000004_task_graph`                      | 旧 Task Graph 与讨论       | 原 Published Projection 与 `task_node_comments`                                                                             |
| `000005_audit_event`                     | Audit                      | `audit_events`                                                                                                              |
| `000006_split_task_execution`            | Task Execution             | `task_node_identities`、`task_node_execution_states`；迁移评论并移除旧 Projection                                           |
| `000007_backfill_current_task_execution` | Task Execution data repair | 为升级前已保存但尚未发布的 Current Version 节点补齐稳定身份和默认执行态                                                     |
| `000008_task_comment_developer_profile`  | Task Discussion            | 将评论作者由 Hub User 改为 Developer Profile，并增加不可删除引用约束                                                        |

`000006` 和 `000007` 负责把旧 Published Projection 数据转换到独立执行层。`000008` 不会猜测 Hub User
与 Developer Profile 的映射：如果升级库中已有旧评论，迁移会中止，必须先由运维显式映射或清理这些记录。
迁移链不再创建更早设计中的 `delivery_request_revisions`、`graph_mutations` 或 `task_graph_drafts`；
使用这些已移除表结构的旧本地数据库仍需重建，不能沿用旧的 `schema_migrations_hub` 版本记录。运行
`pnpm api:generate` 可生成最新接口文档。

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

## 12. 测试与验证

单元测试：

- `delivery-request/domain/version-payload.test.ts`：Schema 严格性、稳定 hash、规范化、legacy
  归一化，以及 `validatePublishable()` 的全部分支（缺 Summary、成环、未汇聚、缺失或重复引用、自环、
  重复边、非法属性、非法引用、单 Summary、末端汇聚及 Diff）；
- `delivery-request/service/delivery-request-service.test.ts`：分组迁移、锁顺序、状态幂等，
  domain port 上使用按用例配置的 mock，不实现另一套有状态 Repository；
- `delivery-request/controller/workflow-router.test.ts`：经 bootstrap 注入替换用例层，验证身份、
  租约、乐观锁、错误映射与 Presenter；Hub User 与 Admin User 路由身份不可互换；
- `delivery-request/infra/cached-workflow-store.test.ts`：KV 命中、未命中、异常回源与 TTL；
- `task-discussion/task-discussion-service.test.ts`：分页、计数回写与授权；
- HTTP 测试另覆盖 User/Admin 身份、旧内部 Agent 密钥、CLI 无租约契约、严格输入、旧路径下线和
  OpenAPI；Gateway 测试覆盖 CLI 只转发给 CLI-aware 服务，Hub 测试覆盖接口级 CLI 声明、显式 Organization/Membership 隔离、
  Organization 只读、CAS Version 提交、User 审批、评论写入拒绝、双确认发布和路由隔离。
- Graph Document 不暴露数据库 UUID；契约可读性由 `make api-check` 与上述测试共同保证。

必测场景：

- 同一个 Delivery Request 只有一个有效的 Hub User/Admin 编辑租约；
- 租约过期接管后，旧编辑器不能保存；
- User/Admin CLI 都不获取 Edit Lease；
- 过期 `expected_current_version_id` 必须在创建 Version 前返回 409，不能覆盖、变基或追加到新 Current；
- Version 创建后不能修改；
- 同一 Delivery Request 最多一个开放 Change；
- 审批期间继续保存不会改变 Candidate；
- 更新 Candidate 会清空双方旧确认；
- User 和 Admin 确认不同 Version 时不能发布；
- Current 新节点发布前可以更新执行态；
- 发布、恢复和旧 Candidate Apply 不改变负责人、排期、执行状态或优先级；
- 发布非法 DAG 不产生部分更新；
- 发布旧于 Current 的 Candidate 后，Current 仍然保留；
- 恢复历史记录会创建新 Version；
- Agent 在提交响应丢失后重读 context，并通过 Current Payload/hash 判断首次提交是否成功；
- Agent 基于过期 Current 生成的结果不能推进 `current_version_id`。

新增 Admin CLI API 时必须补充覆盖：无 Lease 提交、v1 读取后 Current 已推进到 v2 的 409，以及冲突时
不创建 Version、不移动 Current；CLI/Skill 契约测试还必须保证冲突后重新读取，而不是只替换 expected ID
后盲目重试旧 Payload。

契约测试：`platform/database/workflow.postgres.test.ts` 使用真实 PostgreSQL 验证 Hub User/Admin 租约与
保存并发、CLI 乐观提交、审批竞态、未发布节点执行态、节点级乐观锁、UUID 数组负责人、发布和恢复不改
执行态、历史分页及失败事务回滚。需要 `HUB_TEST_DATABASE_URL` 指向以 `_test` 结尾的隔离新库，测试拒绝
复用已有 Hub Schema，不进入默认 `pnpm test`：

```bash
HUB_TEST_DATABASE_URL=... pnpm exec vitest run \
  --config vitest.postgres.config.ts \
  apps/hub-worker/src/platform/database/workflow.postgres.test.ts
```

## 13. 已确认决策与演进约束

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
- 不重新建立聚合所有能力的 `TaskService` 或宽 `TaskRepository`；
- 新工作流不兼容旧前端的 Revision/Mutation 请求，前端必须切换到本文接口。

## 14. 历史方案概述

早期版本描述的方案已在 2026-10 被整体替换，运行时代码与相关 migration 均已删除。此处只保留一段概述，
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
  `000006_split_task_execution` 删除；
- **服务端 Agent 方案**：早期 `docs/sdd/sdd-agent.md`（已删除）描述的服务端 Agent Conversation、
  Analysis 与 Model Run 存储已整体废弃，`apps/ai-worker` 只为构建兼容暂时保留，不再作为 Agent 结果
  存储；AI 旧 `agent-analysis-results` 管理接口已下线，对应 migration `000004` 的 down 只恢复表结构。
  Agent 的当前形态是本地 Skill + CLI，见 §9。

上述旧接口现在一律返回 404，不要在新实现中恢复它们。
