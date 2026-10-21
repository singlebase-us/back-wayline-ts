# Task Graph 与 Delivery Request Version 契约

当前工作流见 [N8N-like SDD](../sdd/sdd-n8n-like-workflow.md)。Graph Mutation、整数 Graph Revision 和管理员私有 Draft 已废弃，旧修改接口返回 404。

## 正式图读取

`GET /api/v1/delivery-requests/{id}/task-graph` 和对应 Admin 路径返回：

```json
{
  "schema_version": "graph-document/v2",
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
        "estimate_source": "manual",
        "status": "not_started",
        "priority": "medium",
        "planned_start_at": null,
        "assignee_developer_profile_ids": []
      },
      "metadata": { "comment_count": 0 }
    },
    {
      "ref": "n_SUMMARY",
      "type": "summary",
      "attributes": { "title": "交付完成" },
      "metadata": { "comment_count": 0 }
    }
  ],
  "edges": [
    {
      "ref": "e_DEP0001",
      "source": "n_TASK001",
      "target": "n_SUMMARY",
      "attributes": {}
    }
  ]
}
```

`graph_id` 等于 Delivery Request ID。`published_version_id` 标识正式契约快照；开发执行字段和评论变化不创建 Version，因此该指针不能用作整个响应的缓存版本。

## 工作区快照

工作区保存使用 `task-graph-version/v1`：

- `graph.nodes` 保存稳定 ref、节点类型及契约字段。Task attributes 包含标题、描述、预计工时和估算来源；Summary attributes 只有标题。
- `graph.edges` 保存 ref、source、target，不携带读取响应中的空 attributes。
- 执行状态、优先级、负责人、排期和 metadata 不属于 Version；接口拒绝这些额外字段。
- 保存快照需要当前有效租约 token 和 `expected_current_version_id`。

Delivery Request 标题和需求描述是当前展示文本，通过 `PATCH /api/v1/admin/delivery-requests/{id}/content` 和 `expected_lock_version` 独立更新；它们不进入图 Version，也不受图 Edit Lease 或审批状态约束。

节点 ref 满足 `^n_[A-Z0-9]{6,61}$`，边 ref 满足 `^e_[A-Z0-9]{6,61}$`。编辑器为新元素分配稳定 ref，并在快照中直接使用；不再使用临时 local ref 或 Mutation Operation。已发布 ref 的节点类型不能改变，历史恢复沿用原 UUID。

自动保存允许尚未完成的图。提交审批与发布时均校验节点字段、工时字段配对、引用完整性、重复边、自环、DAG、唯一 Summary 和所有任务汇聚到 Summary。

## 开发执行字段

管理员通过 `PATCH /api/v1/admin/delivery-requests/{id}/task-nodes/{nodeRef}/execution` 修改 `status`、`priority`、`planned_start_at` 和 `assignee_developer_profile_ids`。正文为所需修改字段的对象；清空负责人使用空数组，清空排期使用 null。

任务标题、描述、工时、节点或边变化需保存完整 Version，再经 User 和 Admin 双方确认发布。发布保留当前执行字段与评论；历史版本恢复同样需要走审批。
