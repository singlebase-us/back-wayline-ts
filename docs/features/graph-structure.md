# Task Graph、Version 与 Execution 契约

> **重要协议：**[`graph-document/v3`](../contracts/task-graph/graph-document.v3.schema.json) 和 [`task-graph-version/v1`](../contracts/task-graph/task-graph-version.v1.schema.json) 是所有 Task Graph 工作流通信的权威协议和共同基础。Hub、前端、Skill 与 CLI 必须遵守；完整消费规则和版本策略见 [Task Graph 协议契约](../contracts/task-graph/README.md)。

当前工作流见 [Task System SDD](../sdd/sdd-task-system.md)。Graph Mutation、整数 Graph Revision、Published Projection 和管理员私有 Draft 已废弃。

## 正式结构图

`GET /api/v1/delivery-requests/{id}/task-graph` 和对应 Admin 路径读取 `published_version_id` 指向的 Version Payload，返回 `graph-document/v3`。其权威 JSON Schema 和有效示例见 [`graph-document.v3.schema.json`](../contracts/task-graph/graph-document.v3.schema.json)。节点 attributes 只包含标题、描述、预计工时和估算来源；评论数是非版本化 metadata；状态、优先级、排期和负责人不在 Graph Document 中。

```json
{
  "schema_version": "graph-document/v3",
  "graph_type": "task-graph/v1",
  "graph_id": "10000000-0000-4000-8000-000000000001",
  "published_version_id": "20000000-0000-4000-8000-000000000001",
  "nodes": [
    {
      "ref": "n_TASK001",
      "type": "task",
      "attributes": {
        "title": "实现登录",
        "description": "实现邮箱密码登录",
        "estimated_minutes": 60,
        "estimate_source": "manual"
      },
      "metadata": { "comment_count": 0 }
    },
    {
      "ref": "n_SUMMARY1",
      "type": "summary",
      "attributes": {
        "title": "登录能力交付"
      },
      "metadata": { "comment_count": 0 }
    }
  ],
  "edges": [
    {
      "ref": "e_TASK001",
      "source": "n_TASK001",
      "target": "n_SUMMARY1",
      "attributes": {}
    }
  ]
}
```

## 工作区快照

工作区保存使用 `task-graph-version/v1`，权威 JSON Schema 见 [`task-graph-version.v1.schema.json`](../contracts/task-graph/task-graph-version.v1.schema.json)：

- `graph.nodes` 保存稳定 ref、节点类型及结构字段；
- `graph.edges` 保存 ref、source、target；
- 执行状态、优先级、负责人、排期和 metadata 不属于 Version，严格 Schema 拒绝这些字段；
- 浏览器等在线编辑器保存快照需要有效 Edit Lease 和 `expected_current_version_id`；User CLI
  不取得 Edit Lease，改用无租约的 `POST /api/v1/delivery-requests/{id}/version-submissions`
  乐观提交，只依赖 `expected_current_version_id` 冲突检测。Admin CLI 的离线提交入口尚未实现，
  Admin 只能走带 Edit Lease 的 `/api/v1/admin/delivery-requests/{id}/*` 工作流路由写入；
- 保存时为第一次出现的 ref 注册永久 Node Identity，因此未发布节点也可以维护执行态。

Delivery Request 标题和需求描述独立更新，不进入图 Version。Web User 使用
`PATCH /api/v1/delivery-requests/{id}/content`，Admin 使用
`PATCH /api/v1/admin/delivery-requests/{id}/content`，User CLI 复用 Web User API，并通过
`organization_id` Query 提供显式组织范围。两个 API 复用同一内容更新用例并提交
`expected_lock_version`；CLI 请求还受 Gateway method/path 白名单约束，且 Organization、Delivery
Request 归属和当前 Membership 必须一致。

节点 ref 满足 `^n_[A-Z0-9]{6,61}$`，边 ref 满足 `^e_[A-Z0-9]{6,61}$`。ref 跨所有 Version 稳定且不得复用；同一 ref 的节点类型不得改变。

## 任务执行态

User 和 Admin 分别通过以下接口读取跨版本共享的 `task-execution-document/v1`：

```text
GET /api/v1/delivery-requests/{id}/task-execution
GET /api/v1/admin/delivery-requests/{id}/task-execution
```

执行态本身不版本化：文档默认只投影 Current 版本图中的节点，可携带可选的 `version_id`
Query 投影任意所属版本（典型用途是叠加 Published 图）。被历史版本删除的节点的 identity
与执行态行仍然保留，restore 相关版本后原样重现。

管理员更新单个节点：

```text
PATCH /api/v1/admin/delivery-requests/{id}/task-execution/nodes/{nodeRef}
```

请求必须携带 `expected_lock_version`，并可修改 `status`、`priority`、`planned_start_at` 和 `assignee_developer_profile_ids`。负责人是最多 20 个、不重复的 Developer Profile UUID，数据库以 `UUID[]` 保存；服务端验证当前 Profile 可分配并规范排序。

执行更新不需要 Graph Edit Lease、不创建 Version、不改变 Current、Candidate 或 Published，也不参与审批。Apply、恢复和发布旧于 Current 的 Candidate 都不会写执行表。

旧路径 `/task-nodes/{nodeRef}/execution` 已删除并返回 404。

## 版本工作流与评论路由

User 与 Admin 使用同一组工作流路由，只差 `/api/v1/admin` 前缀：

```text
GET    /delivery-requests/{id}/workspace        # 响应内嵌完整 request 快照，详情页无需再单独读取
POST   /delivery-requests/{id}/edit-lease
PUT    /delivery-requests/{id}/edit-lease
DELETE /delivery-requests/{id}/edit-lease
POST   /delivery-requests/{id}/versions          # 保存快照
GET    /delivery-requests/{id}/versions          # 分页历史；每项不含 version_payload，详情走 /versions/{versionId}
GET    /delivery-requests/{id}/versions/{versionId}
POST   /delivery-requests/{id}/versions/{versionId}/restore
GET    /delivery-requests/{id}/version-diff
POST   /delivery-requests/{id}/changes           # 提交审批
GET    /delivery-requests/{id}/changes
GET    /delivery-requests/{id}/changes/{changeId}
POST   /delivery-requests/{id}/changes/{changeId}/commands   # 确认/驳回/撤回
```

Change 状态为 `waiting_review`、`changes_requested`、`applied`、`withdrawn`，双确认由
`user_confirmed_version_id` 与 `admin_confirmed_version_id` 记录，发布时两者必须指向同一
Version。Version 携带 `source_agent_analysis_id`，标记由 Agent 或 CLI 链路写入。

节点评论是非版本化讨论，路径挂在 Graph 之下：

```text
GET  /api/v1/delivery-requests/{id}/task-graph/nodes/{nodeRef}/comments
GET  /api/v1/delivery-requests/{id}/task-graph/comments          # node_refs 逗号分隔，单次 ≤100
GET  /api/v1/admin/delivery-requests/{id}/task-graph/nodes/{nodeRef}/comments
POST /api/v1/admin/delivery-requests/{id}/task-graph/nodes/{nodeRef}/comments
GET  /api/v1/admin/delivery-requests/{id}/task-graph/comments
```

批量路由按节点分组返回评论，每条评论内嵌 `developer_profile`（`id`、`name`、`avatar_uri`），
客户端渲染一次图的全部评论只需一个请求，不必再逐个节点分页或回查开发者资料。

User 侧只读评论，尚不提供创建入口；评论创建目前仅 Admin 可用。

## CLI 专用入口

User CLI 经 Gateway method/path 白名单访问，读取上下文与提交版本各一个：

```text
GET  /api/v1/delivery-requests/{id}/context
POST /api/v1/delivery-requests/{id}/version-submissions
```

`context` 返回组织视图、Delivery Request、`current_version`、可空的 `published_version`、
可空的 `open_change` 以及 `supported_schemas`（`task-graph-version/v1` 与
`graph-document/v3`）。`version-submissions` 只创建一个 Version 并将其设为 Current，同时登记
节点执行态，不创建 Change——离线链路的审批仍走 `POST /changes`。缺少
`expected_current_version_id` 或与 Current 不一致时返回 409。两者都要求请求带
`organization_id`，且 Organization、Delivery Request 归属与当前 Membership 必须一致。
