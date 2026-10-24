# N8N-like Delivery Request 版本与审批工作流

> 状态：在线工作流与 User CLI 无租约提交已实现；Admin CLI 离线提交尚待实现
>
> 版本：1.7
>
> 最后更新：2026-10-25
>
> 适用迁移：`migrations/hub/000003_delivery_request.*.sql`
>
> **Task Graph 协议：**[`graph-document/v3`](../contracts/task-graph/graph-document.v3.schema.json) 与 [`task-graph-version/v1`](../contracts/task-graph/task-graph-version.v1.schema.json) 是 Hub、前端、Skill 和 CLI 的权威通信契约。消费规则、语义约束和升级策略见 [Task Graph 协议契约](../contracts/task-graph/README.md)。
>
> **Agent 运行边界：**AI Worker 已废弃且当前不使用。第一版 Agent 在客户本地运行，通过
> Skill + CLI 和用户委托凭证访问 Hub；鉴权设计见 [Agent CLI 接入与鉴权](./sdd-agent-cli-auth.md)。
> 具体路由、Service 与 DTO 复用规则见 [Hub CLI API](./sdd-cli-api.md)。

## 1. 设计结论

Task Graph 使用类似 n8n 的单工作区版本模型；Delivery Request 标题和描述作为当前展示文本独立维护：

- 每个 Delivery Request 只有一个共享编辑工作区；
- 同一时间只有一个在线编辑器可以取得编辑租约；所有 CLI 基于读取到的 Current 离线生成并乐观提交，不参与租约；
- 每次保存任务图产生一个不可变的完整 Version；
- `current_version_id` 指向最新编辑版本；
- `published_version_id` 指向当前正式版本；
- Change 固定一个候选 Version，并由 User 和 Admin 双方确认；
- 审批期间可以继续编辑，新 Version 不会改变正在审批的 Version；
- 系统不提供 Branch、Merge、Rebase 或多工作区合并。

该模型废除此前的 Change Set、需求 Revision、图 Revision、Graph Mutation 和 User/Admin 私有草稿方案。

## 2. 领域关系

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

`delivery_requests.title` 与 `description` 是可独立修改的当前展示文本。Version 是唯一结构事实；正式图直接读取 `published_version_id` 指向的 Payload，不再维护节点和边的 Published Projection。Node Identity、Execution State 和评论跨 Version 存在。

## 3. Version Payload

`task-graph-version/v1` 是 Task Graph 契约的完整快照：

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

Version 包含：

- Task Node 的稳定 `ref`、类型、标题和描述；
- 预计工时和估算来源；
- Dependency Edge 的稳定 `ref` 和两个端点。

Version 不包含：

- Delivery Request 标题和需求描述；
- 任务执行状态；
- 内部优先级；
- 负责人；
- 计划开始时间；
- 评论和评论计数；
- 实际工时及其他执行数据。

管理员可以通过独立 API 直接维护这些执行字段。发布 Version 不访问执行表，因此不会重置执行进度。

Version Payload 在计算 SHA-256 前必须规范化：对象键稳定、节点按 `ref` 排序、边按 `ref` 排序。数据库保存结果，不在约束中重复实现 JSON Schema 和 DAG 规则。

新写入只接受 `task-graph-version/v1`。读取历史 `delivery-request-version/v1` 时，Store 会丢弃其中旧的 `request` 展示字段，规范化为纯图快照并重算返回的内容 hash，确保历史 Diff、恢复和 Agent 幂等重试继续工作。

## 4. 数据表

### 4.1 `hub.delivery_request_versions`

不可变的任务图版本快照。

| 字段                       | 说明                                       |
| -------------------------- | ------------------------------------------ |
| `id`                       | Version ID                                 |
| `delivery_request_id`      | 所属 Delivery Request                      |
| `version_payload`          | `task-graph-version/v1` 完整快照           |
| `content_hash`             | 规范化 Payload 的 SHA-256                  |
| `name` / `description`     | 人工命名和版本说明                         |
| `is_autosaved`             | 是否由自动保存产生                         |
| `source_agent_analysis_id` | 旧 AI Worker 来源字段；待 CLI 接入迁移替换 |
| `created_by_type/id`       | 版本创建者                                 |
| `created_at`               | 创建时间                                   |

Version 创建后不更新。恢复历史版本时复制旧 Payload，创建新的 Version，而不是移动 `current_version_id` 到旧记录。

### 4.2 `hub.delivery_request_edit_leases`

Hub User 或管理员通过浏览器等在线编辑器持续编辑共享工作区时，使用短期排他租约。CLI 不属于在线
编辑器，User CLI 和 Admin CLI 都不使用该表。

| 字段                     | 说明                       |
| ------------------------ | -------------------------- |
| `delivery_request_id`    | 主键，每个请求最多一个租约 |
| `editor_type/id`         | 当前编辑者                 |
| `lease_token`            | 编辑请求携带的不可猜测令牌 |
| `expires_at`             | 租约过期时间               |
| `acquired_at/updated_at` | 获取和续租时间             |

租约由应用层原子获取和续租。过期租约可以被其他 Hub User 或管理员接管；旧在线编辑器之后的保存因
令牌或 `expected_current_version_id` 不匹配而失败。任何 CLI 都不获取租约。

### 4.3 `hub.delivery_request_changes`

对一个不可变候选 Version 的审批请求，不再保存 Graph Mutation 或 Change Payload。

| 字段                          | 说明                                                 |
| ----------------------------- | ---------------------------------------------------- |
| `baseline_version_id`         | 开始审批时的正式版本，用于 Diff                      |
| `candidate_version_id`        | 当前固定审批的候选版本                               |
| `status`                      | `waiting_review/changes_requested/applied/withdrawn` |
| `user_confirmed_version_id`   | User 确认的准确 Version                              |
| `admin_confirmed_version_id`  | Admin 确认的准确 Version                             |
| `admin_confirmed_by`          | 实际确认的 Admin                                     |
| `feedback`                    | 要求修改的意见                                       |
| `lock_version`                | 审批命令的技术乐观锁                                 |
| `created_by_* / updated_by_*` | 创建者和最近操作者                                   |
| `applied_at/withdrawn_at`     | 终态时间                                             |

同一 Delivery Request 最多有一个开放 Change。已应用和已撤回的 Change 构成审批历史。

### 4.4 `hub.delivery_requests`

移除：

- `current_revision_number`；
- `graph_revision`。

增加：

- `current_version_id`：最新保存的工作区 Version；
- `published_version_id`：当前正式结构 Version；
- `lock_version`：聚合命令的技术乐观锁。

新建 Delivery Request 时，应用使用 `gen_random_uuid()` 或应用层 UUID 生成器产生空图初始 Version ID，并让 Current 和 Published 同时指向它。Delivery Request 和初始 Version 在一个事务中插入；两个 Version 外键为延迟校验，以支持该创建顺序。

### 4.5 `hub.task_node_identities`

为所有保存过的 Version 中出现的节点注册稳定 UUID。`(delivery_request_id, node_ref)` 唯一，`node_type` 创建后不可改变；节点不再出现在 Current 或 Published 时也不删除 Identity。`comment_count` 是评论模块维护的非版本化投影。

### 4.6 `hub.task_node_execution_states`

普通 Task Identity 对应一条跨版本共享的执行态，保存状态、内部优先级、计划开始时间、负责人 UUID 数组和节点级 `lock_version`。Summary 不创建执行态。负责人只用于展示，以最多 20 个 UUID 的规范排序数组整体替换，不建立元素级外键。

### 4.7 `hub.task_node_comments`

节点评论属于 Task Execution。Hub User 和 Agent 只能分页读取，不能创建、编辑或删除；Admin 可以代表
Developer Profile 创建。评论作者与认证操作者是两个概念：

- `developer_profile_id` 是非空外键，保存评论所代表的 Developer Profile；
- 发起写入的实际 Admin User 只记录在 Audit Event 的 `actor_type`、`actor_id` 和请求上下文中；
- 创建请求必须显式提供 `developer_profile_id`，服务端拒绝不存在或已软删除的 Developer Profile；
- 评论继续位于 Version 之外，不改变 Current、Candidate、Published 或 Change；
- 评论创建与 `comment_count` 投影更新保持同一事务。

第一版不提供评论编辑、删除、回复、附件或提及。`request_changes.feedback` 属于 Change 状态命令，
不写入节点评论表。

## 5. 编辑与自动保存

Hub User/Admin 在线交互编辑流程：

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

自动保存允许记录尚未完成的中间工作状态，例如暂时缺少 Summary Node 或暂时没有连接完所有边。保存时
`versionPayloadSchema` 已经生效：`schema_version` 必须是 `task-graph-version/v1`，节点和边只允许契约
声明的字段，`ref` 形态与数量上限受检，普通节点必须同时携带 `title`、`description`、
`estimated_minutes`、`estimate_source` 四个键（后两者可以为 `null`），Summary 节点只允许 `title`；
`canonicalPayload` 还会拒绝同一 `ref` 重复出现。留到 Version 被固定为 Change Candidate 时才校验的是
语义规则：恰好一个 Summary、标题与描述非空白、`estimated_minutes` 与 `estimate_source` 同时为空或
同时非空、边的两端引用存在、禁止自环和重复边、Summary 无出边、每个普通节点至少一条出边、整图无环；
发布事务中再次执行同一校验。无实际内容变化时，应用可以跳过创建 Version。

同一在线编辑者的多个浏览器标签页也必须携带 `expected_current_version_id`，避免晚到请求覆盖新内容。

User CLI 和 Admin CLI 都不进入上述租约流程。CLI 读取 Current 后离线生成，并以读取到的 Version ID
作为 `expected_current_version_id` 一次性提交。服务端先锁定 Delivery Request，再比较 Current；如果
A 基于 v1 生成期间 B 已将 Current 推进到 v2，A 的提交返回 `409 current_version_conflict`，不创建
Version、不移动 Current，也不把 A 的旧 Payload 自动变基为 v2 的后继。A 必须重新读取 v2，再由
Agent 判断重新生成、显式合并或放弃。

## 6. 审批状态机

```text
waiting_review
├── 双方确认同一 candidate → applied
├── 任一方要求修改 → changes_requested
└── 发起方撤回 → withdrawn

changes_requested
├── 固定新的 candidate → waiting_review
└── 发起方撤回 → withdrawn
```

Change 更新 `candidate_version_id` 时必须：

1. 候选 Version 属于同一 Delivery Request；
2. 候选 Payload 通过完整需求字段、引用和 DAG 校验；
3. 清空 User 和 Admin 的旧确认；
4. 清空旧确认时间和确认 Admin；
5. 增加 `lock_version`；
6. 回到 `waiting_review`。

当前实现中，创建 Change 不隐式确认；User 和 Admin 都必须显式确认候选版本。Agent 提交不代表任何人确认。

## 7. 审批期间继续编辑

Review 固定 Version，工作区可以继续前进：

```text
published_version_id = V3
candidate_version_id = V5
current_version_id   = V7
```

V7 不会悄悄改变 V5 的审批内容。需要改审 V7 时，显式更新 Change 的 `candidate_version_id`，并使双方对 V5 的确认失效。

因此系统不需要“过期草稿自动抛弃”，也不需要合并两份草稿。

## 8. 发布事务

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

`current_version_id` 不必等于 Candidate。发布旧于当前工作区的 Version 是合法行为，后续编辑内容仍然保留。

应用失败时整个事务回滚，Change 保持未应用。重复应用已经 `applied` 的 Change 返回已发布 Version，不重复修改任务图。

## 9. 历史、Diff 与恢复

- 历史按 `(created_at, id)` 倒序读取；
- Diff 比较两个完整 Version Payload；
- Change 默认比较 `baseline_version_id` 和 `candidate_version_id`；
- 恢复旧版本会创建一个包含旧 Payload 的新 Version；
- 自动保存版本可以设置保留策略；
- Published、当前、审批中或人工命名的 Version 不得被保留策略删除。

当前数据库迁移不实现自动清理，避免在核心数据模型中提前绑定保留周期。Version 的不可变性由应用层只追加 API 和 Store 保证；不提供更新、删除 Version 的接口，也不增加数据库不可变触发器。

## 10. 本地 Agent 协作

Agent 宿主在客户本地拥有 Conversation、模型执行和代码库上下文。Wayline 不保存 Analysis、Model
Run 或思考过程。Hub User API 通过 CLI 白名单提供 Organization 只读，以及 Task Group、Delivery
Request、工作区、Version、Change 和执行态只读能力，并接收最终 `task-graph-version/v1`。

CLI 使用当前 Hub User 明确授权的受限凭证。Agent 不是独立身份，也不是 Organization Member；
Hub 将写入归因到发起操作的 Hub User（审计 `actor_type = user`，并记录 `request_id`）。当前
`hub.audit_events` 没有调用渠道与 CLI Session 字段，`agent_cli` 渠道归因仍属未实现的设计。
Agent 不建立独立
分支，也不取得 Edit Lease；写入共享工作区时使用 `expected_current_version_id` 做乐观并发校验，
过期结果返回 409。

离线提交不依赖 Analysis ID，也不维护 `Idempotency-Key` 或额外去重表；它仅通过
`expected_current_version_id` 保证不会覆盖已经前进的 Current。重试消歧规则见
[Agent CLI 接入与鉴权](./sdd-agent-cli-auth.md)。

## 11. 迁移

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

`000006` 和 `000007` 负责把当前仓库的旧 Published Projection 数据转换到独立执行层。`000008` 不会猜测
Hub User 与 Developer Profile 的映射：如果升级库中已有旧评论，迁移会中止，必须先由运维显式映射或清理
这些记录。迁移链不再创建更早设计中的 `delivery_request_revisions`、`graph_mutations` 或
`task_graph_drafts`；使用这些已移除表结构的旧本地数据库仍需重建，不能沿用旧的
`schema_migrations_hub` 版本记录。

初始 Version 在创建 Delivery Request 的业务事务中使用随机 UUID 建立，`current_version_id` 和 `published_version_id` 同时指向该 Version。两个外键采用延迟校验，以支持先插入 Delivery Request、再插入初始 Version。

## 12. 必测场景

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
- Agent 在提交响应丢失后重读 context，并通过 Current Payload/hash 判断首次提交是否成功。
- Agent 基于过期 Current 生成的结果不能推进 `current_version_id`。

## 13. 实现与接口

Delivery Request Module 负责 Version、Edit Lease、Change 和发布协调；Task Graph Module 从 Published Version 组装纯结构 Graph Document；Task Execution Module 负责稳定 Identity、共享执行态及节点级并发控制。平台将所有 Store 绑定到同一个 PostgreSQL 事务，审计失败会回滚对应命令。

工作区保存和审批发布锁定 Delivery Request；执行更新通过 `task_node_execution_states.lock_version` 并发控制，不取得图编辑租约，也不锁定整个请求。正式图读取先取得 Published 指针，再读取不可变 Version，因此不需要 `FOR UPDATE`。

交互编辑租约固定为 60 秒，使用数据库时钟。租约未过期时，第二个标签页即使属于同一编辑者也不能重新获取；只能凭现有 token 续租。工作区查询仅返回持有者和过期时间，不返回 token。

User 前缀为 `/api/v1/delivery-requests/{id}`，Admin 前缀为 `/api/v1/admin/delivery-requests/{id}`：

| 方法                | 后缀                                   | 行为                                                                              |
| ------------------- | -------------------------------------- | --------------------------------------------------------------------------------- |
| GET                 | `/workspace`                           | Current、Published、开放 Change 与租约持有者                                      |
| GET                 | `/context`                             | CLI 专用一致性上下文：组织、需求、Current、Published、开放 Change 与支持的 Schema |
| POST / PUT / DELETE | `/edit-lease`                          | 获取、续租、释放租约                                                              |
| POST / GET          | `/versions`                            | 保存完整快照、分页历史                                                            |
| POST                | `/version-submissions`                 | CLI 专用无租约提交，只创建 Version 并推进 Current                                 |
| GET                 | `/versions/{versionId}`                | 不可变版本详情                                                                    |
| POST                | `/versions/{versionId}/restore`        | 复制历史快照为新的 Current                                                        |
| GET                 | `/version-diff?before=UUID&after=UUID` | 比较节点和边                                                                      |
| POST / GET          | `/changes`                             | 发起审批、分页审批历史                                                            |
| GET                 | `/changes/{changeId}`                  | 审批详情及 Baseline/Candidate Diff                                                |
| POST                | `/changes/{changeId}/commands`         | `confirm`、`request_changes`、`replace_candidate`、`withdraw`                     |

浏览器等在线编辑入口的 Hub User 和 Admin 保存、恢复都需要 `lease_token` 与
`expected_current_version_id`。所有 CLI Version 提交入口只接受身份上下文和
`expected_current_version_id`，不接受 `lease_token`。Admin CLI 必须使用独立的离线提交应用用例，不能
把现有在线保存接口的 `lease_token` 简单改成可选。当前代码仍保留基于
`source_agent_analysis_id` 的旧内部接口，但产品不得使用。发起审批需要
`candidate_version_id` 与 `expected_published_version_id`；审批命令需要 `expected_lock_version`，确认
必须同时携带精确的 `candidate_version_id`。并发或过期请求返回 409。重复确认已应用的同一
Candidate 返回原 Change，不重复发布。

上表描述浏览器 User 与 Admin API。`/context` 与 `/version-submissions` 是例外：它们只在 User 前缀
注册（`createOfflineWorkflowRouter` 使用完整绝对路径），Admin 没有对应的离线入口。浏览器 User 可以通过 Lease 保存和恢复 Version；User API 也允许
`replace_candidate`。CLI 通过 Gateway 白名单复用 User API，使用 `expected_current_version_id` 无 Lease
提交新 Version，并可对开放 Change 执行 User 一侧的 `replace_candidate`；CLI 白名单不包含 Lease、
特殊恢复接口或 Admin 确认。

Hub User 和管理员分别通过 `PATCH /api/v1/delivery-requests/{id}/content` 与
`PATCH /api/v1/admin/delivery-requests/{id}/content` 独立修改标题和需求描述；User CLI 复用前一个
User API，并携带 `organization_id` Query。请求都携带 `expected_lock_version`。CLI 请求还经过 Gateway
method/path 白名单，并由 Hub 验证实时 Membership、显式
Organization 边界与 Delivery Request 归属。该操作不需要 Edit Lease，不创建 Version，不改变
Current、Published 或正在审批的 Candidate，也不会清除任何确认。发布或恢复任务图时始终保留
Delivery Request 当时最新的标题和描述。

组织成员可查看工作区、版本和差异，提交已有版本审批、代表 User 批准或要求修改，以及撤回本人提交
的审批。`request_changes.feedback` 是审批状态命令的原因，不是评论。Agent 使用受限 CLI Session 代表
当前 Hub User 执行同一组 User 审批能力，并可离线生成、乐观提交 Version；Version 提交与发起审批是
两个独立事务。Hub User 和管理员的在线编辑器保留租约，但对应 CLI 一律不使用租约。审计记录归因的
Hub User、动作、资源和
请求 ID；调用渠道与 CLI Session 尚未进入 `hub.audit_events` 表结构。撤回仅限原始提交者。所有 Agent Delivery Request 路由显式携带 Organization ID；资源及
版本必须属于该 Organization 和当前请求，非成员及跨组织/跨请求引用返回 404。

正式图读取保持 `GET .../task-graph` 路径，返回纯结构 `graph-document/v3`。服务直接读取 `published_version_id` 对应的不可变 Version，并按稳定 ref 合并评论计数；不读取节点或边 Projection。

User/Admin 通过各自前缀下的 `GET .../task-execution` 读取 `task-execution-document/v1`。管理员通过 `PATCH .../task-execution/nodes/{nodeRef}` 修改负责人、开始时间、优先级和执行状态；请求携带节点执行态的 `expected_lock_version`，严格拒绝标题、描述、工时和图结构字段。旧 `/task-nodes/{nodeRef}/execution` 路径已删除。管理员状态接口允许在 `planning`、`developing` 和 `completed` 之间显式切换。审批发布只会自动执行 `planning → developing`，不会把已经完成的需求重新打开。

新建请求的初始版本只包含空图，两个指针同时指向它；它表示尚未规划的初始状态。此后所有 Change Candidate 必须通过完整 DAG 校验。

## 14. CLI 接入与旧内部接口

User CLI 通过 Gateway 复用 `/hub/api/v1` User API，使用 User Worker 的浏览器设备授权和受限
CLI Session。Gateway 验证 Access JWT 后注入可信 Hub User、client ID 和 Session ID，并通过 HTTP
method/path 白名单限制该凭证；Hub 继续检查实时 Organization Membership。CLI 对 Organization 只读，并提供当前 Hub User 有权
执行的 Task Group、Delivery Request、Version 和 User 一侧审批能力；节点评论属于执行态，CLI
只能读取。CLI 白名单不提供 Organization 写入、Edit Lease、Task Execution/评论写入、Membership
管理、Admin 确认或绕过双确认的直接发布。

当前代码中的 `/internal/v1/delivery-requests/{id}`、`X-Internal-API-Key`、`HUB_AGENT_API_KEY`、固定
Agent 身份和 `source_agent_analysis_id` 属于已废弃的 AI Worker 接入方案。它们在新 CLI 链路实现
前暂时保留兼容，但当前产品不得调用。新链路完成回归后再以独立变更移除，不能把内部共享密钥
分发给 CLI。

旧 Revision、Graph Mutation、管理员 Draft 的 Domain、DTO、Repository、Service、Router 和测试
已移除；旧接口返回 404。AI 的旧 `agent-analysis-results` 管理接口也已下线。AI Worker 及其既有
Schema 暂时保留为废弃代码，不再作为 Agent 结果存储。

Hub 历史迁移已重写，旧库需按第 11 节重建。新工作流不兼容旧前端的 Revision/Mutation 请求；前端必须切换到本节接口。运行 `pnpm api:generate` 可生成最新接口文档。

## 15. 验证

- 领域测试覆盖稳定 hash、严格快照字段、缺失引用、重复引用、环、自环、单 Summary、末端汇聚及 Diff。
- 当前 HTTP 测试覆盖 User/Admin 身份、旧内部 Agent 密钥、CLI 无租约契约、严格输入、旧路径下线和
  OpenAPI；Gateway 测试覆盖 CLI User API 白名单，Hub 测试覆盖显式 Organization/Membership 隔离、
  Organization 只读、CAS Version 提交、User 审批、评论写入拒绝、双确认发布和路由隔离。
- 新增 Admin CLI API 时必须覆盖无 Lease 提交、v1 读取后 Current 已推进到 v2 的 409，以及冲突时
  不创建 Version、不移动 Current；CLI/Skill 契约测试还必须保证冲突后重新读取，而不是只替换
  expected ID 后盲目重试旧 Payload。
- `apps/hub-worker/src/platform/database/workflow.postgres.test.ts` 使用真实 PostgreSQL 验证 Hub User/Admin 租约与保存并发、CLI 乐观提交、审批竞态、未发布节点执行态、节点级乐观锁、UUID 数组负责人、发布和恢复不改执行态、历史分页及失败事务回滚。
- 数据库测试使用新的隔离测试库，通过 `HUB_TEST_DATABASE_URL=... pnpm exec vitest run --config vitest.postgres.config.ts apps/hub-worker/src/platform/database/workflow.postgres.test.ts` 运行；测试拒绝复用已有 Hub Schema。
