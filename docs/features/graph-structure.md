# Task Graph、Version 与 Execution 契约

> **重要协议：**[`graph-document/v3`](../contracts/task-graph/graph-document.v3.schema.json) 和 [`task-graph-version/v1`](../contracts/task-graph/task-graph-version.v1.schema.json) 是所有 Task Graph 工作流通信的权威协议和共同基础。Hub、前端、Skill 与 CLI 必须遵守；完整消费规则和版本策略见 [Task Graph 协议契约](../contracts/task-graph/README.md)。

当前工作流见 [N8N-like SDD](../sdd/sdd-n8n-like-workflow.md)。Graph Mutation、整数 Graph Revision、Published Projection 和管理员私有 Draft 已废弃。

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
- 浏览器等在线编辑器保存快照需要有效 Edit Lease 和 `expected_current_version_id`；User/Admin CLI
  都不取得 Edit Lease，只使用 `expected_current_version_id` 乐观提交；
- 保存时为第一次出现的 ref 注册永久 Node Identity，因此未发布节点也可以维护执行态。

Delivery Request 标题和需求描述独立更新，不进入图 Version。Web User 使用
`PATCH /api/v1/delivery-requests/{id}/content`，Admin 使用
`PATCH /api/v1/admin/delivery-requests/{id}/content`，User Agent 使用显式组织范围的
`PATCH /api/v1/agent/organizations/{organizationId}/delivery-requests/{deliveryRequestId}`。
三个入口复用同一内容更新用例并提交 `expected_lock_version`；Agent 入口还必须携带可信 CLI Session
上下文，且路径 Organization、Delivery Request 归属和当前 Membership 必须一致。

节点 ref 满足 `^n_[A-Z0-9]{6,61}$`，边 ref 满足 `^e_[A-Z0-9]{6,61}$`。ref 跨所有 Version 稳定且不得复用；同一 ref 的节点类型不得改变。

## 任务执行态

User 和 Admin 分别通过以下接口读取跨版本共享的 `task-execution-document/v1`：

```text
GET /api/v1/delivery-requests/{id}/task-execution
GET /api/v1/admin/delivery-requests/{id}/task-execution
```

管理员更新单个节点：

```text
PATCH /api/v1/admin/delivery-requests/{id}/task-execution/nodes/{nodeRef}
```

请求必须携带 `expected_lock_version`，并可修改 `status`、`priority`、`planned_start_at` 和 `assignee_developer_profile_ids`。负责人是最多 20 个、不重复的 Developer Profile UUID，数据库以 `UUID[]` 保存；服务端验证当前 Profile 可分配并规范排序。

执行更新不需要 Graph Edit Lease、不创建 Version、不改变 Current、Candidate 或 Published，也不参与审批。Apply、恢复和发布旧于 Current 的 Candidate 都不会写执行表。

旧路径 `/task-nodes/{nodeRef}/execution` 已删除并返回 404。
