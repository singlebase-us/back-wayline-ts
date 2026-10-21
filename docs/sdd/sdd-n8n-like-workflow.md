# N8N-like Delivery Request 版本与审批工作流

> 状态：当前设计
>
> 版本：1.1
>
> 最后更新：2026-10-21
>
> 适用迁移：`migrations/hub/000003_delivery_request.*.sql`

## 1. 设计结论

Delivery Request 和 Task Graph 使用类似 n8n 的单工作区版本模型：

- 每个 Delivery Request 只有一个共享编辑工作区；
- 同一时间只有一个 User、Admin 或 Agent 可以取得编辑租约；
- 每次保存产生一个不可变的完整 Version；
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
```

`delivery_requests`、`task_nodes` 和 `dependency_edges` 是正式发布版本的查询投影。Version 是审批、历史、比较和恢复的事实记录。

## 3. Version Payload

`delivery-request-version/v1` 是 Delivery Request 用户契约字段的完整快照：

```json
{
  "schema_version": "delivery-request-version/v1",
  "request": {
    "title": "实现企业登录",
    "description": "支持企业成员通过邮箱登录"
  },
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

- Delivery Request 标题和需求描述；
- Task Node 的稳定 `ref`、类型、标题和描述；
- 预计工时和估算来源；
- Dependency Edge 的稳定 `ref` 和两个端点。

Version 不包含：

- 任务执行状态；
- 内部优先级；
- 负责人；
- 计划开始时间；
- 评论和评论计数；
- 实际工时及其他执行数据。

管理员可以直接维护这些执行字段。发布 Version 时必须保留已有节点的当前执行字段。

Version Payload 在计算 SHA-256 前必须规范化：对象键稳定、节点按 `ref` 排序、边按 `ref` 排序。数据库保存结果，不在约束中重复实现 JSON Schema 和 DAG 规则。

## 4. 数据表

### 4.1 `hub.delivery_request_versions`

不可变的完整版本快照。

| 字段                       | 说明                                   |
| -------------------------- | -------------------------------------- |
| `id`                       | Version ID                             |
| `delivery_request_id`      | 所属 Delivery Request                  |
| `version_payload`          | `delivery-request-version/v1` 完整快照 |
| `content_hash`             | 规范化 Payload 的 SHA-256              |
| `name` / `description`     | 人工命名和版本说明                     |
| `is_autosaved`             | 是否由自动保存产生                     |
| `source_agent_analysis_id` | 生成该版本的 AI Analysis 逻辑引用      |
| `created_by_type/id`       | 版本创建者                             |
| `created_at`               | 创建时间                               |

Version 创建后不更新。恢复历史版本时复制旧 Payload，创建新的 Version，而不是移动 `current_version_id` 到旧记录。

### 4.2 `hub.delivery_request_edit_leases`

共享工作区的短期排他编辑租约。

| 字段                     | 说明                       |
| ------------------------ | -------------------------- |
| `delivery_request_id`    | 主键，每个请求最多一个租约 |
| `editor_type/id`         | 当前编辑者                 |
| `lease_token`            | 编辑请求携带的不可猜测令牌 |
| `expires_at`             | 租约过期时间               |
| `acquired_at/updated_at` | 获取和续租时间             |

租约由应用层原子获取和续租。过期租约可以被其他参与者接管；旧编辑器之后的保存因令牌或 `expected_current_version_id` 不匹配而失败。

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
- `published_version_id`：正式投影对应的 Version；
- `lock_version`：聚合命令的技术乐观锁。

新建 Delivery Request 时，应用使用 `gen_random_uuid()` 或应用层 UUID 生成器产生初始 Version ID，并让 Current 和 Published 同时指向它。Delivery Request 和初始 Version 在一个事务中插入；两个 Version 外键为延迟校验，以支持该创建顺序。

## 5. 编辑与自动保存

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

自动保存允许记录尚未完成的中间工作状态，例如暂时缺少 Summary Node 或暂时没有连接完所有边。保存时只校验 Payload 可解析、Schema Version、资源边界和引用格式；必填字段、引用完整性和最终 DAG 在 Version 被固定为 Change Candidate 时校验，并在发布事务中再次校验。无实际内容变化时，应用可以跳过创建 Version。

同一用户的多个浏览器标签页也必须携带 `expected_current_version_id`，避免晚到请求覆盖新内容。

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

提交者是 User 时，提交动作可以同时写入 User 确认；提交者是 Admin 时可以同时写入 Admin 确认；Agent 提交不代表任何人确认。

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
锁定 DeliveryRequestChange
→ 校验状态和 lock_version
→ 校验双方 confirmed_version_id = candidate_version_id
→ 加载并校验 Candidate Version
→ 锁定 DeliveryRequest
→ 计算 Candidate 与正式投影的差异
→ 更新 Delivery Request 用户契约字段
→ 软删除候选版本中不存在的边和节点
→ 更新或恢复已有节点
→ 创建新节点和边
→ 保留执行字段、负责人、排期和评论
→ 校验最终 DAG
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

当前数据库迁移不实现自动清理，避免在核心数据模型中提前绑定保留周期。

## 10. AI 协作

Conversation、Message、Agent Analysis、Model Run 和实际模型上下文仍由 AI Worker 所有。

Agent 成功结果可以是：

- `message`：仅回复用户；
- `delivery_request_version`：提供候选 `delivery-request-version/v1`。

AI 通过 Hub 接口创建 Version。Hub 使用 `source_agent_analysis_id` 保证一次 Analysis 最多对应一个 Version。Agent 不建立独立分支；写入共享工作区时同样遵守 Edit Lease 和 `expected_current_version_id`。

## 11. 迁移

系统尚未上线，Hub migration 已压缩为当前最终结构，并按领域模块拆分：

| Migration                  | 模块                    | 主要数据表                                                                                                                  |
| -------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `000001_organization`      | Organization            | `organizations`、`organization_memberships`                                                                                 |
| `000002_developer_profile` | Developer Profile       | `developer_profiles`                                                                                                        |
| `000003_delivery_request`  | Delivery Request 与审批 | `task_groups`、`delivery_requests`、`delivery_request_versions`、`delivery_request_edit_leases`、`delivery_request_changes` |
| `000004_task_graph`        | Task Graph 与讨论       | `task_nodes`、`task_node_developer_assignments`、`dependency_edges`、`task_node_comments`                                   |
| `000005_audit_event`       | Audit                   | `audit_events`                                                                                                              |

新 migration 不包含旧数据转换，也不再创建 `delivery_request_revisions`、`graph_mutations` 或 `task_graph_drafts`。已有本地 Hub 数据库必须重建，不能沿用旧的 `schema_migrations_hub` 版本记录。

初始 Version 在创建 Delivery Request 的业务事务中使用随机 UUID 建立，`current_version_id` 和 `published_version_id` 同时指向该 Version。两个外键采用延迟校验，以支持先插入 Delivery Request、再插入初始 Version。

## 12. 必测场景

- 同一个 Delivery Request 只有一个有效编辑租约；
- 租约过期接管后，旧编辑器不能保存；
- 过期 `expected_current_version_id` 不能覆盖新 Version；
- Version 创建后不能修改；
- 同一 Delivery Request 最多一个开放 Change；
- 审批期间继续保存不会改变 Candidate；
- 更新 Candidate 会清空双方旧确认；
- User 和 Admin 确认不同 Version 时不能发布；
- 发布时保留负责人、排期、执行状态、优先级和评论；
- 发布非法 DAG 不产生部分更新；
- 发布旧于 Current 的 Candidate 后，Current 仍然保留；
- 恢复历史记录会创建新 Version；
- Agent 重试不会重复创建同一 Analysis 对应的 Version。
