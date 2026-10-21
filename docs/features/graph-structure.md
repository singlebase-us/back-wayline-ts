# Task Graph、Version 与 Execution 契约

当前工作流见 [N8N-like SDD](../sdd/sdd-n8n-like-workflow.md)。Graph Mutation、整数 Graph Revision、Published Projection 和管理员私有 Draft 已废弃。

## 正式结构图

`GET /api/v1/delivery-requests/{id}/task-graph` 和对应 Admin 路径读取 `published_version_id` 指向的 Version Payload，返回 `graph-document/v3`。节点 attributes 只包含标题、描述、预计工时和估算来源；评论数是非版本化 metadata；状态、优先级、排期和负责人不在 Graph Document 中。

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
    }
  ],
  "edges": []
}
```

## 工作区快照

工作区保存使用 `task-graph-version/v1`：

- `graph.nodes` 保存稳定 ref、节点类型及结构字段；
- `graph.edges` 保存 ref、source、target；
- 执行状态、优先级、负责人、排期和 metadata 不属于 Version，严格 Schema 拒绝这些字段；
- 保存快照需要有效 Edit Lease 和 `expected_current_version_id`；
- 保存时为第一次出现的 ref 注册永久 Node Identity，因此未发布节点也可以维护执行态。

Delivery Request 标题和需求描述通过 `PATCH /api/v1/admin/delivery-requests/{id}/content` 独立更新，不进入图 Version。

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
