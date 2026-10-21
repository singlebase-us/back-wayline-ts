# Graph JSON 契约

> 状态：旧 Graph Mutation 契约，仅用于说明现有实现。Delivery Request 的目标写入契约已由 [`delivery-request-version/v1`](../sdd/sdd-n8n-like-workflow.md) 取代；新设计不再使用图 Revision 或 Graph Mutation。

本文定义两个可组合的 JSON 契约：

- `Graph Document` 表示某一 revision 的完整有向图，用于读取、预览、缓存和校验结果；
- `Graph Mutation` 表示基于某一 revision 的原子写操作批次，一个 JSON 可以包含多个节点和边操作。

契约的核心目标是同时对 AI 和 RESTful API 友好：标识稳定且易于复制，操作意图明确，并发更新可检测，整批写入可校验、可预览、可审计。

## 1. 通用约定

### 1.1 契约与业务 Profile

通用契约只定义图的外层结构和写操作语义。具体业务通过 `graph_type` 选择 Profile，Profile 负责定义：

- 允许的节点类型；
- 各节点类型和边允许的 `attributes`；
- 图级业务不变量；
- 属性修改和状态转换规则。

`task-graph/v1` 是 Wayline 的第一个 Profile。生产环境不允许未知 `graph_type`，也不允许未经 Profile Schema 定义的属性。

### 1.2 引用

图内存在三种标识：

| 标识      | 示例                   | 用途                                             | 生成方         |
| --------- | ---------------------- | ------------------------------------------------ | -------------- |
| 数据库 ID | UUID                   | 持久化内部主键，不出现在图 JSON 中               | 服务端         |
| 持久引用  | `n_7K2M9P`、`e_4F8Q1C` | Graph Document、Mutation、日志和错误中的稳定引用 | 服务端         |
| 临时引用  | `$node_1`、`$edge_1`   | 同一 Mutation 内引用尚未持久化的实体             | Agent 或客户端 |

持久引用必须稳定、不可修改、删除后不得复用。它是不携带业务含义的短标识，调用方不得解析其排序或结构。

Agent 不生成已有节点或边的持久引用，只能从输入中精确复制。新建实体使用当前 Mutation 内唯一的临时引用，写入成功后由服务端返回映射。

## 2. Graph Document

```json
{
  "schema_version": "graph-document/v1",
  "graph_type": "task-graph/v1",
  "graph_id": "018f6f54-4120-7f36-b1c8-50b36d15d781",
  "revision": 3,
  "nodes": [
    {
      "ref": "n_1A2B3C",
      "type": "task",
      "attributes": {
        "title": "设计认证方案",
        "description": "明确认证流程、Token 生命周期和安全边界。",
        "status": "not_started",
        "priority": "high",
        "assignee_developer_profile_ids": [],
        "planned_start_at": null,
        "estimated_minutes": 240,
        "estimate_source": "ai"
      },
      "metadata": { "comment_count": 2 }
    },
    {
      "ref": "n_4D5E6F",
      "type": "task",
      "attributes": {
        "title": "实现认证接口",
        "description": "实现登录、Token 刷新和退出接口。",
        "status": "not_started",
        "priority": "high",
        "assignee_developer_profile_ids": [],
        "planned_start_at": null,
        "estimated_minutes": 480,
        "estimate_source": "ai"
      },
      "metadata": { "comment_count": 0 }
    },
    {
      "ref": "n_8K9M1N",
      "type": "task",
      "attributes": {
        "title": "编写认证测试",
        "description": "覆盖认证成功、失败、过期和撤销场景。",
        "status": "not_started",
        "priority": "medium",
        "assignee_developer_profile_ids": [],
        "planned_start_at": null,
        "estimated_minutes": 180,
        "estimate_source": "ai"
      },
      "metadata": { "comment_count": 1 }
    },
    {
      "ref": "n_7G8H9J",
      "type": "summary",
      "attributes": {
        "title": "认证功能交付完成"
      },
      "metadata": { "comment_count": 0 }
    }
  ],
  "edges": [
    {
      "ref": "e_1A2B3C",
      "source": "n_1A2B3C",
      "target": "n_4D5E6F",
      "attributes": {}
    },
    {
      "ref": "e_7G8H9J",
      "source": "n_4D5E6F",
      "target": "n_8K9M1N",
      "attributes": {}
    },
    {
      "ref": "e_8K9M1N",
      "source": "n_8K9M1N",
      "target": "n_7G8H9J",
      "attributes": {}
    }
  ]
}
```

### 2.1 顶层字段

| 字段             | 类型      | 说明                                                 |
| ---------------- | --------- | ---------------------------------------------------- |
| `schema_version` | `string`  | 图文档契约版本，当前固定为 `graph-document/v1`       |
| `graph_type`     | `string`  | 业务 Profile 及其版本                                |
| `graph_id`       | `string`  | 图资源的稳定 ID；Task Graph 使用 Delivery Request ID |
| `revision`       | `integer` | 当前图修订号，初始未建图状态为 `0`                   |
| `nodes`          | `array`   | 节点扁平列表                                         |
| `edges`          | `array`   | 有向边扁平列表                                       |

`nodes` 的顺序不表示执行或显示顺序，边方向只由 `source` 和 `target` 表达。服务端应当使用固定规则稳定排序节点和边，便于缓存、diff 和 Agent 重试。

### 2.2 节点

```json
{
  "ref": "n_4D5E6F",
  "type": "task",
  "attributes": {
    "title": "实现认证接口",
    "description": "实现登录、Token 刷新和退出接口。"
  },
  "metadata": {
    "comment_count": 3
  }
}
```

- `ref` 是服务端分配的持久节点引用；
- `type` 选择 Profile 中的节点类型；
- `attributes` 是业务属性对象，必须由对应的 Profile Schema 严格定义。
- `metadata.comment_count` 是非删除评论数量的只读投影，不属于节点业务属性，也不参与 Graph Mutation 或 `revision` 计算。

正式图通过评论计数投影读取该值。草稿预览中的既有节点保留当前计数，新建节点的计数为 `0`。

### 2.3 边

```json
{
  "ref": "e_1A2B3C",
  "source": "n_1A2B3C",
  "target": "n_4D5E6F",
  "attributes": {}
}
```

- `ref` 是服务端分配的持久边引用；
- `source` 和 `target` 必须引用当前图内的节点；
- `attributes` 在边没有业务属性时使用空对象。

所有边都是从 `source` 指向 `target` 的单向边，不包含类型。同一张图中不允许出现相同 `source` 和 `target` 的重复边。边仍使用独立持久引用，用于精确更新、删除和审计。

## 3. Graph Mutation

Graph Mutation 是针对某一基础 revision 的原子 Change Set。它明确表达创建、修改和删除意图，不通过“完整图中缺少某个节点”隐式推断删除。

```json
{
  "schema_version": "graph-mutation/v1",
  "graph_type": "task-graph/v1",
  "graph_id": "018f6f54-4120-7f36-b1c8-50b36d15d781",
  "base_revision": 3,
  "mutation_id": "018f6f54-4120-7f36-b1c8-50b36d15d790",
  "summary": "用安全审查替换原测试任务，并调整状态和优先级",
  "operations": [
    {
      "op_id": "op_1",
      "op": "delete_edge",
      "edge_ref": "e_7G8H9J"
    },
    {
      "op_id": "op_2",
      "op": "delete_edge",
      "edge_ref": "e_8K9M1N"
    },
    {
      "op_id": "op_3",
      "op": "delete_node",
      "node_ref": "n_8K9M1N"
    },
    {
      "op_id": "op_4",
      "op": "create_node",
      "local_ref": "$node_1",
      "node_type": "task",
      "attributes": {
        "title": "执行安全审查",
        "description": "检查认证边界、密钥管理和 Token 撤销行为。",
        "status": "not_started",
        "priority": "high",
        "assignee_developer_profile_ids": [],
        "planned_start_at": null,
        "estimated_minutes": 120,
        "estimate_source": "ai"
      }
    },
    {
      "op_id": "op_5",
      "op": "create_edge",
      "local_ref": "$edge_1",
      "source_ref": "n_4D5E6F",
      "target_ref": "$node_1",
      "attributes": {}
    },
    {
      "op_id": "op_6",
      "op": "create_edge",
      "local_ref": "$edge_2",
      "source_ref": "$node_1",
      "target_ref": "n_7G8H9J",
      "attributes": {}
    },
    {
      "op_id": "op_7",
      "op": "update_node",
      "node_ref": "n_4D5E6F",
      "set_attributes": {
        "priority": "urgent"
      },
      "unset_attributes": []
    },
    {
      "op_id": "op_8",
      "op": "update_node",
      "node_ref": "n_1A2B3C",
      "set_attributes": {
        "status": "designing"
      },
      "unset_attributes": []
    }
  ]
}
```

### 3.1 顶层字段

| 字段             | 类型      | 说明                                           |
| ---------------- | --------- | ---------------------------------------------- |
| `schema_version` | `string`  | 写操作契约版本，当前固定为 `graph-mutation/v1` |
| `graph_type`     | `string`  | 目标图的业务 Profile，必须与当前图一致         |
| `graph_id`       | `string`  | 目标图 ID                                      |
| `base_revision`  | `integer` | Agent 产生这批操作时看到的 revision            |
| `mutation_id`    | `string`  | 幂等键；重试同一请求时保持不变                 |
| `summary`        | `string`  | 供开发者确认和审计的变更摘要，不参与业务校验   |
| `operations`     | `array`   | 非空操作列表，整批原子提交                     |

`graph_id`、`graph_type`、`base_revision` 和 `mutation_id` 应由 Agent 宿主程序填入。Agent 主要输出 `summary` 和 `operations`，不需要生成资源 ID 或修订号。

## 4. 写操作

### 4.1 节点操作

#### create_node

```json
{
  "op_id": "op_1",
  "op": "create_node",
  "local_ref": "$node_1",
  "node_type": "task",
  "attributes": {
    "title": "执行安全审查",
    "description": "检查认证边界、密钥管理和 Token 撤销行为。"
  }
}
```

`local_ref` 在当前 Mutation 的所有新节点中唯一。新节点的最终属性必须直接放在 `create_node` 中，不允许在同一 Mutation 内再对它执行 `update_node`。

#### update_node

```json
{
  "op_id": "op_2",
  "op": "update_node",
  "node_ref": "n_4D5E6F",
  "set_attributes": {
    "priority": "urgent",
    "assignee_developer_profile_ids": []
  },
  "unset_attributes": []
}
```

- `set_attributes` 按顶层属性名赋值，值可以显式为 `null`；
- `unset_attributes` 删除可选属性；
- 两者不得包含相同属性；
- `ref` 和 `type` 不是 attributes，不可修改；
- 嵌套对象以整个顶层属性为更新单位，不支持数组下标或任意 JSON Pointer 修改。

Profile 决定属性是必填、可选还是可空。例如，Task Graph 清空负责人应使用 `set_attributes: { "assignee_developer_profile_ids": [] }`，而不是 unset。负责人数组不允许重复，每个任务节点最多可指派 20 个 Developer。

#### delete_node

```json
{
  "op_id": "op_3",
  "op": "delete_node",
  "node_ref": "n_8K9M1N"
}
```

`delete_node` 不隐式删除边。同一 Mutation 必须显式包含所有关联边的 `delete_edge`，使 Agent、开发者确认页和审计记录都能看到完整影响。

### 4.2 边操作

#### create_edge

```json
{
  "op_id": "op_4",
  "op": "create_edge",
  "local_ref": "$edge_1",
  "source_ref": "n_4D5E6F",
  "target_ref": "$node_1",
  "attributes": {}
}
```

`source_ref` 和 `target_ref` 可以引用已有节点，也可以引用当前 Mutation 中通过 `create_node` 声明的临时节点。

#### update_edge

```json
{
  "op_id": "op_5",
  "op": "update_edge",
  "edge_ref": "e_4F8Q1C",
  "set_attributes": {
    "label": "blocks"
  },
  "unset_attributes": []
}
```

`update_edge` 只修改边属性。`source` 和 `target` 不可修改；调整端点时，必须显式删除旧边并创建新边。

#### delete_edge

```json
{
  "op_id": "op_6",
  "op": "delete_edge",
  "edge_ref": "e_4F8Q1C"
}
```

## 5. Mutation 执行语义

### 5.1 原子性

一个 Mutation 是一个不可分割的 Change Set。服务端在单个数据库事务中：

1. 校验 Schema、`graph_type` 和请求身份；
2. 锁定目标图并比较 `base_revision`；
3. 解析持久引用和临时引用；
4. 检测同批操作冲突；
5. 在内存中构造最终图；
6. 对最终图执行 Profile 完整校验；
7. 持久化节点、边、审计记录和新 revision。

任何一步失败都不得产生部分写入。一批 Mutation 成功后 revision 只增加一次，不按 operation 数量增加。

### 5.2 操作顺序

`operations` 数组顺序只用于展示和错误定位，不表示分步提交顺序。服务端对整个 Change Set 求值，因此“删边 + 删节点”不依赖它们在数组中的先后位置。

为保证结果唯一，服务端必须拒绝：

- 同一实体在同一 Mutation 中同时更新和删除；
- 同一实体出现多个更新操作；
- 新建后又更新或删除同一临时实体；
- 相同 `local_ref` 或 `op_id` 重复；
- 对同一属性同时 `set` 和 `unset`。

### 5.3 并发与幂等

- `base_revision` 不等于服务端当前 revision 时返回 `GRAPH_REVISION_CONFLICT`；
- Agent 必须重新读取图并重新规划，不得只替换 revision 后盲目重试；
- 相同 `mutation_id` 与相同请求体重试时返回首次结果；
- 相同 `mutation_id` 对应不同请求体时返回幂等键冲突；
- 不存在的节点或边不视为删除成功，而是返回结构化错误，避免隐藏 Agent 的错误引用。

## 6. RESTful API 映射

通用路由：

```text
GET  /api/v1/graphs/{graph_id}
POST /api/v1/graphs/{graph_id}/mutation-previews
POST /api/v1/graphs/{graph_id}/mutations
GET  /api/v1/graphs/{graph_id}/mutations/{mutation_id}
```

- `GET` 返回当前 Graph Document，可同时返回 `ETag`；
- `mutation-previews` 使用与正式写入完全相同的 Mutation JSON，返回校验结果和变更预览，但不改变图；
- 正式写入使用 `POST .../mutations`，因为它创建了可审计、可幂等查询的 Mutation 资源；
- URL 中的 `graph_id` 必须与 JSON 一致；
- HTTP `Idempotency-Key` 可以与 `mutation_id` 使用相同值；
- 如果同时使用 `If-Match`，其值必须与 `base_revision` 一致。

Task Graph 可以使用领域化路由，但保持相同 JSON 语义：

```text
GET  /api/v1/delivery-requests/{id}/task-graph
POST /api/v1/delivery-requests/{id}/task-graph/mutation-previews
POST /api/v1/delivery-requests/{id}/task-graph/mutations
```

### 6.1 校验预览响应

```json
{
  "valid": true,
  "graph_id": "018f6f54-4120-7f36-b1c8-50b36d15d781",
  "base_revision": 3,
  "resulting_revision": 4,
  "diff": {
    "created_nodes": ["$node_1"],
    "updated_nodes": ["n_1A2B3C", "n_4D5E6F"],
    "deleted_nodes": ["n_8K9M1N"],
    "created_edges": ["$edge_1", "$edge_2"],
    "updated_edges": [],
    "deleted_edges": ["e_7G8H9J", "e_8K9M1N"]
  }
}
```

校验结果返回结构化 diff，供 Agent 自修复或开发者确认页展示。预览不为临时引用分配持久引用；客户端使用当前 Graph Document、Mutation 和 diff 渲染预期结果。

### 6.2 写入响应

```json
{
  "mutation_id": "018f6f54-4120-7f36-b1c8-50b36d15d790",
  "graph_id": "018f6f54-4120-7f36-b1c8-50b36d15d781",
  "previous_revision": 3,
  "revision": 4,
  "created_refs": {
    "nodes": {
      "$node_1": "n_2P3Q4R"
    },
    "edges": {
      "$edge_1": "e_5S6T7V",
      "$edge_2": "e_8W9X1Y"
    }
  }
}
```

客户端需要最新完整图时可以再次 `GET`，或使用 `Prefer: return=representation` 请求在写入响应中附带 Graph Document。

### 6.3 错误响应

```json
{
  "code": "GRAPH_NODE_HAS_EDGES",
  "message": "删除节点前必须显式删除关联边",
  "path": "/operations/2",
  "details": {
    "op_id": "op_3",
    "node_ref": "n_8K9M1N",
    "edge_refs": ["e_8K9M1N"]
  }
}
```

错误必须包含稳定错误码和 JSON Pointer。与某个 operation 相关时，`details` 同时返回 `op_id` 和相关实体引用，使 Agent 可以定位并修正局部错误。

## 7. Task Graph Profile

`task-graph/v1` 定义两种节点。图中所有边使用通用单向边语义：

### 7.1 Task Node

```json
{
  "ref": "n_4D5E6F",
  "type": "task",
  "attributes": {
    "title": "实现认证接口",
    "description": "实现登录、Token 刷新和退出接口。",
    "status": "not_started",
    "priority": "high",
    "assignee_developer_profile_ids": [],
    "planned_start_at": null,
    "estimated_minutes": 480,
    "estimate_source": "ai"
  }
}
```

| 属性                             | 类型               | 说明                                                      |
| -------------------------------- | ------------------ | --------------------------------------------------------- |
| `title`                          | `string`           | 非空白任务标题                                            |
| `description`                    | `string`           | 非空白任务描述，最大 20000 字符                           |
| `status`                         | `string`           | `not_started`、`designing`、`implementing` 或 `completed` |
| `priority`                       | `string`           | `low`、`medium`、`high` 或 `urgent`                       |
| `assignee_developer_profile_ids` | `UUID[]`           | 负责人 Developer Profile ID 列表，最多 20 个且不可重复    |
| `planned_start_at`               | `datetime \| null` | ISO 8601 时间                                             |
| `estimated_minutes`              | `integer \| null`  | 非负预计分钟数                                            |
| `estimate_source`                | `string \| null`   | `manual` 或 `ai`；必须与预计时间同时为空或同时存在        |

### 7.2 Summary Node

```json
{
  "ref": "n_7G8H9J",
  "type": "summary",
  "attributes": {
    "title": "认证功能交付完成"
  }
}
```

Summary Node 是每张 Task Graph 唯一的汇总终点，只拥有标题，不拥有描述、状态、优先级、负责人、
计划开始时间或预计工时。Task Node 的 `description` 创建时必填、可通过 `set_attributes` 更新，
但不能通过 `unset_attributes` 清空。

### 7.3 Dependency Edge

Task Graph 中的边固定表示“前置节点指向后继节点”，不定义业务属性：

```json
{
  "ref": "e_1A2B3C",
  "source": "n_1A2B3C",
  "target": "n_4D5E6F",
  "attributes": {}
}
```

Task Graph Profile 必须在最终图上校验：

- 恰好存在一个 Summary Node；
- Summary Node 没有出边；
- 不存在自环、重复边或环；
- 每个 Task Node 最终都能到达 Summary Node；
- 每个末端 Task Node 直接指向 Summary Node；
- Task Node 和 Summary Node 只使用各自允许的属性；
- 状态转换、执行中改图和删除规则符合 Task Graph domain 策略。

Task Node 评论、工时记录和附件是独立资源，不属于 Graph Document，它们的变化不增加图 revision。

## 8. AI Structured Output 约束

提供给 Agent 的 JSON Schema 必须：

- 对 Mutation 顶层对象、每种 operation 和 Profile attributes 设置 `additionalProperties: false`；
- 使用 `op` 作为 operation 的判别字段，为每种 operation 定义独立 Schema；
- 使用 `type` 作为节点的判别字段；
- 所有枚举使用稳定英文值，本地化只发生在展示层；
- 如果当前候选实体数量可控，把已有 `node_ref` 和 `edge_ref` 动态收窄为 `enum`；
- 不允许 Agent 生成数据库 UUID 或已有实体的持久引用；
- 不使用 RFC 6902 数组下标路径，不使用自然语言替代结构化依赖；
- 限制单次 Mutation 的最大 operation 数量和单个属性值大小；
- 服务端始终重新执行 Schema、权限、引用、并发和图业务校验，不信任 Agent 输出。

当图较大时，不应每次把整张图放入 Agent 上下文。应先按标题、类型、状态或引用检索候选节点，再提供相关子图和必要边界节点。Mutation 仍由服务端对完整当前图执行最终校验。
