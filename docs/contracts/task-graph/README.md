# Task Graph 协议契约

> **重要：本目录中的两个 JSON Schema 是 Wayline 所有 Task Graph 工作流通信的权威协议和共同基础。**
>
> Hub Worker、前端、Skill 和 CLI 只要读取、生成、校验或传输任务图，就必须遵循这里的版本化契约，不得维护私有的平行结构。

本目录是协议发布源。以下仓库内的同名 Schema 是发布副本，必须与这里逐字节一致：

- `front-wayline-user/docs/contracts/task-graph/`
- `front-wayline-admin/docs/contracts/task-graph/`
- `skill-wayline` 中需要读取 Graph 的 Skill references
- `skill-wayline-admin` 中需要读取 Graph 的 Skill references

Schema 中的 `title`、`description` 和 `examples` 统一使用英文，避免协议文件因消费者语言不同而分叉。修改发布源后依次运行 `pnpm protocol:manifest`、`pnpm protocol:sync`，再在 Wayline 工作区运行 `pnpm protocol:check:workspace`。

## 权威文件

- [`graph-document.v3.schema.json`](./graph-document.v3.schema.json)：`graph-document/v3`，用于读取已经发布的任务图文档；包含稳定结构字段和读取时合并的 metadata。
- [`task-graph-version.v1.schema.json`](./task-graph-version.v1.schema.json)：`task-graph-version/v1`，用于保存、传输、Diff 和审批的不可变任务图版本快照。

JSON Schema 负责可机器校验的结构、类型、枚举和资源上限。Hub 中的 Zod Schema、OpenAPI、数据库读写和领域校验必须与这里保持一致；如果实现与本目录冲突，应先修正实现或发布新的协议版本，不能让调用方猜测差异。

[`protocol-manifest.json`](./protocol-manifest.json) 固定两个文件的 SHA-256。每个消费仓库都必须在测试中校验本地副本；不能仅比较解析后的 JSON，因为空白、字段顺序和换行也属于逐字节一致性要求。

## 消费规则

所有消费者必须先读取 `schema_version`，再选择对应 Schema：

1. Hub 对外读取任务图时返回 `graph-document/v3`。
2. Admin、Agent、Skill 和 CLI 生成候选版本时提交 `task-graph-version/v1`。
3. Skill 和 CLI 不得把执行状态、负责人、优先级、排期、评论或 Delivery Request 展示文本写入 Version Payload。
4. Skill 和 CLI 修改已有图时必须保留未被删除节点和边的稳定 `ref`，不得复用已删除的 ref，也不得改变同一节点 ref 的类型。
5. `graph-document/v3` 是读取投影，不能原样作为保存请求；生成新版本时必须去掉 `graph_id`、`published_version_id`、`metadata` 和 edge `attributes`，包装为 `task-graph-version/v1`。
6. HTTP 或 CLI 的传输 envelope 可以包含请求 ID和状态，但其中的图对象必须原样遵守本目录契约。

## 语义校验

标准 JSON Schema 无法完整表达按 ref 唯一、跨版本稳定和 DAG 等约束。候选版本进入审批或发布前还必须满足：

- 节点 ref 在图内唯一，边 ref 在图内唯一；
- 所有边的 `source` 和 `target` 都引用存在的节点；
- 不允许自环，也不允许重复的 `(source, target)`；
- 图必须无环；
- 除初始空图外，恰好有一个 `summary` 节点；
- `summary` 是唯一汇点，所有 `task` 最终都能到达它；
- 非空标题和 Task 描述不能只包含空白；
- `estimated_minutes` 与 `estimate_source` 必须同时为 null 或同时非 null。

保存中的自动草稿可以暂时只满足结构 Schema；审批和发布必须满足全部语义规则。初始 Delivery Request 允许使用 nodes、edges 均为空的正式图。

## 规范化与版本升级

计算 Version 内容 hash 前，节点按 `ref` 排序，边按 `ref` 排序，然后对规范 JSON 计算 SHA-256。对象不得携带 Schema 未声明的字段。

已经发布的协议文件不可原地改变语义。如果需要增加字段、改变约束或删除字段：

1. 新建新的版本化 Schema 文件；
2. 使用新的 `schema_version`；
3. 先让读取方兼容新旧版本；
4. 再切换 Skill、CLI 和写入方；
5. 最后按明确的迁移与废弃策略移除旧版本。
