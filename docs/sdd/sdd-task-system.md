# Task System 软件设计说明

> 状态：历史实现说明；旧 Revision、Mutation 和 Draft 代码已删除，当前实现及接口以 [N8N-like Delivery Request 工作流](./sdd-n8n-like-workflow.md) 为准
>
> 版本：0.1
>
> 最后更新：2026-10-19
>
> 上层设计：[Hub Worker 软件设计说明](./sdd-hub.md)
>
> 需求来源：[Wayline 工作台 PRD](../prd/prd.md)
>
> 图数据契约：[Task Graph JSON Structure](../features/graph-structure.md)

## 1. 目标

Task System 承载客户交付需求、正式任务图和围绕任务节点的协作。设计目标是：

- 客户需求可以持续追加、修订，并完整回溯历史；
- 客户需求与内部正式任务图分离；
- Graph Mutation 在并发、幂等、校验、持久化和审计方面保持原子性；
- 数据库承担结构约束，DAG 完整性由业务层控制；
- Delivery Request、Task Graph 与 Task Discussion 按变化原因拆成独立 Module；
- Task System 通过语义化能力与 Organization、Developer Profile 和 Audit 协作，不直接依赖其他 Module 的 Repository。

## 2. 范围与非目标

### 2.1 当前范围

- Task Group 创建、查询、重命名和删除；
- 删除普通分组时将其中 Delivery Request 移回默认分组；
- Delivery Request 创建、查询、移动、完整快照修订和历史查询；
- Admin User 手动更新 Delivery Request 状态；
- Graph Document 查询；
- Graph Mutation 预览、提交、结果查询、revision 乐观锁和幂等重放；
- Task Node 评论创建和分页查询；
- PostgreSQL Adapter 与按用例配置的 port mock；
- 所有写入与 Audit Event 同事务提交。

### 2.2 当前不提供

- AI/Agent 自动分析和自动状态流转；
- 评论编辑、删除、回复树、附件、提及和 Admin 评论；
- Task Graph 历史快照和执行中改图审批；
- 实际工时、订阅、额度、通知和前端页面。

## 3. 领域语言

### 3.1 Delivery Request

Hub User 提交的、可迭代且可回溯的交付需求。`delivery_requests` 保存当前快照，`delivery_request_revisions` 保存不可变的完整历史快照。

Delivery Request 不等同于任务或工单，也不等同于已经确认的 Task Graph。

### 3.2 Task Graph

针对一个 Delivery Request 的正式执行计划。图由 Task Node、唯一 Summary Node 和 Dependency Edge 构成，对外 JSON 使用稳定 `ref`，不暴露数据库 UUID。

### 3.3 Graph Mutation

针对一张 Task Graph 的、带 revision 检查和幂等键的原子操作批次。系统先在内存中构造最终图并完成校验，再持久化整批变更。

Graph Mutation 不是 JSON Patch，也不是整图覆盖。

### 3.4 Task Discussion

围绕 Task Node 的协作时间线。当前只包含 Hub User 创建的纯文本评论。评论正文不属于 Graph
Document，但节点会携带只读的 `metadata.comment_count` 投影；评论变化不改变 Delivery Request
revision、Graph revision 或状态。

## 4. Module 划分

```text
apps/hub-worker/src/module/
├── delivery-request/
│   ├── app/
│   │   └── dto.ts
│   ├── controller/
│   ├── domain/
│   ├── infra/
│   └── service/
│       └── delivery-request-service.ts
├── task-graph/
│   ├── app/
│   │   └── dto.ts
│   ├── controller/
│   ├── domain/
│   │   ├── graph.ts
│   │   ├── persistence-plan.ts
│   │   ├── store.ts
│   │   └── task-graph.ts
│   ├── infra/
│   └── service/
│       └── graph-mutation-service.ts
└── task-discussion/
    ├── app/
    ├── controller/
    ├── domain/
    ├── infra/
    └── service/
        └── task-discussion-service.ts
```

每个顶层目录本身是一个业务 Module。`app/` 只放 API 输入输出契约和 DTO；用例、事务与跨领域端口编排放在 `service/`，避免把架构上的 Module 概念误映射为 `app/*-module.ts` 类。

### 4.1 Delivery Request Module

拥有：

- Task Group；
- Delivery Request 当前快照；
- Delivery Request Revision；
- Delivery Request 状态；
- 分组删除与需求迁移的事务规则。

Task Group 与 Delivery Request 保持在同一 Module，因为删除分组、锁定默认分组和迁移需求是一个原子业务操作。为了表面上的 CRUD 对称性单独建立 Task Group Module 会暴露更多事务顺序，不能增加 Interface 的深度。

### 4.2 Task Graph Module

拥有：

- Task Node、Summary Node 和 Dependency Edge；
- Graph Document 序列化；
- Graph Mutation 规划和最终状态校验；
- revision 乐观锁；
- `mutation_id` 幂等协议；
- 锁定、写入顺序、mutation result 持久化和审计协作。

这是 Task System 中的 deep Module。调用方只发起图读取、预览、提交或结果查询，不了解节点表、边表、锁顺序或 SQL 写入顺序。

### 4.3 Task Discussion Module

拥有：

- Task Node 评论；
- 评论创建；
- 正序游标分页；
- 评论与节点、Organization 的定位协作。

Task Discussion 不拥有 Task Node。其持久化 Adapter 通过 `(deliveryRequestId, nodeRef)` 定位节点，并只向应用层返回评论所需的 `taskNodeId` 和 `organizationId`。

## 5. Module 协作与依赖

```text
Delivery Request Module ──→ Organization Access

Task Graph Module ────────→ Organization Access
                      └───→ Developer Eligibility
                      └───→ Audit Repository

Task Discussion Module ───→ Organization Access
                      └───→ Audit Repository
```

### 5.1 Organization Access

Organization Module 提供：

- Organization 是否存在；
- Hub User 是否具有有效 Membership。

Task System 不接收 `OrganizationRepository`，也不知道 Membership 表的查询方式。无权限的 Hub User 与不存在资源统一返回 404，避免泄漏资源存在性。

### 5.2 Developer Eligibility

Developer Profile Module 提供批量“是否都可分配”的能力。Task Graph Repository 不得直接查询 Developer Profile 表。

当前“可分配”只表示 Developer Profile 存在且未软删除。后续增加可用状态、组织范围或排期规则时，只扩展 Developer Profile 提供的能力，不修改 Graph Mutation 的持久化 Adapter。

### 5.3 Audit 协作

每个写 Module 在自己的事务内追加 Audit Event：

- Delivery Request Module 记录分组、需求、修订和状态变化；
- Task Graph Module 每个成功 Mutation 记录一条 `task_graph.mutated`；
- Task Discussion Module 记录评论创建。

Audit 失败时整个业务写入回滚。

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

- 每个有效 Organization 有且只有一个有效默认分组；
- 默认分组以 `isDefault = true` 标识，`name = null`；
- 前端根据 `isDefault` 展示本地化的“默认分组”；
- 默认分组不能重命名或删除；
- 删除普通分组时，锁定该分组和默认分组，将需求迁移后再软删除。
- 创建或移动 Delivery Request 时先锁定目标分组，避免与分组删除并发后引用已软删除分组；移动操作保持“分组后、需求前”的锁顺序。

### 6.2 Delivery Request 与 Revision

```text
DeliveryRequest
├── id: UUID
├── organizationId: UUID
├── taskGroupId: UUID
├── title: string
├── description: string
├── status: DeliveryRequestStatus
├── currentRevisionNumber: positive integer
├── graphRevision: non-negative integer
├── userId: UUID
├── isDeleted: boolean
├── createdAt: timestamptz
└── updatedAt: timestamptz

DeliveryRequestRevision
├── id: UUID
├── deliveryRequestId: UUID
├── revisionNumber: positive integer
├── title: string
├── description: string
├── changeSummary: string | null
├── userId: UUID
├── isDeleted: boolean
├── createdAt: timestamptz
└── updatedAt: timestamptz
```

- 只能由目标 Organization Member 创建和修订；
- 创建时同时写入 `revisionNumber = 1` 的初始完整快照；
- 追加修订必须携带 `base_revision_number`；
- 当前快照和新 Revision 在同一事务中写入；
- 既有 Revision 内容不更新，历史版本号不复用；
- Admin User 不能代替 Hub User 创建或修订客户需求。

### 6.3 Delivery Request 状态

| 状态               | 含义                         |
| ------------------ | ---------------------------- |
| `pending_analysis` | 等待 Agent 分析              |
| `agent_analyzing`  | Agent 正在分析               |
| `analysis_failed`  | Agent 出错，分析未完成       |
| `needs_revision`   | 等待客户补充或调整需求       |
| `confirming`       | 开发者正在确认需求与执行计划 |
| `developing`       | 正式计划已确认并进入开发     |
| `completed`        | 交付工作已完成               |

- MVP 不建立状态跳转图；
- Admin User 可以在七种状态之间手动切换；
- 重复设置当前状态幂等成功，不重复写审计；
- `completed` 不要求其他普通节点全部完成；
- `completed` 不根据节点状态自动进入，并允许重新打开。

### 6.4 Task Graph

```text
TaskNode
├── id: UUID
├── deliveryRequestId: UUID
├── nodeRef: stable string
├── nodeType: task | summary
├── title: string
├── description: string（task 非空且最大 20000；summary 内部为空）
├── status: not_started | designing | implementing | completed | null
├── priority: low | medium | high | urgent | null
├── assigneeDeveloperProfileIds: UUID[]
├── plannedStartAt: timestamptz | null
├── estimatedMinutes: integer | null
├── estimateSource: manual | ai | null
├── isDeleted: boolean
├── createdAt: timestamptz
└── updatedAt: timestamptz

TaskNodeDeveloperAssignment
├── taskNodeId: UUID
├── developerProfileId: UUID
└── createdAt: timestamptz

DependencyEdge
├── id: UUID
├── deliveryRequestId: UUID
├── edgeRef: stable string
├── predecessorTaskNodeId: UUID
├── successorTaskNodeId: UUID
├── isDeleted: boolean
├── createdAt: timestamptz
└── updatedAt: timestamptz
```

- 每张正式图必须恰好存在一个 Summary Node；
- 普通 Task Node 必须包含非空描述；Summary Node 不暴露描述属性；
- 负责人通过关联表存储；每个普通节点最多 20 人，列表不可重复，清空时提交空数组；
- Summary Node 没有出边；
- 图必须无环；
- 所有普通节点最终可达 Summary Node；
- 所有末端普通节点直接连接 Summary Node；
- 删除节点必须在同一 Mutation 中显式删除全部关联边；
- 节点和边软删除后，其持久 `ref` 不得复用；
- DAG 完整性是业务层规则，不使用 PostgreSQL 递归函数或触发器实现。

### 6.5 Task Node Comment

- 评论通过 Task Node 数据库 ID 持久化，通过 `nodeRef` 暴露；
- 只允许目标 Organization Member 创建和读取；
- 当前是纯文本扁平时间线；
- 按 `(createdAt, id)` 正序稳定分页；
- 节点软删除后评论作为历史记录保留；
- 评论正文不嵌入 Graph Document；节点只返回非删除评论数量的只读投影；
- 创建评论与递增 `task_nodes.comment_count` 在同一事务中完成；
- 草稿新建节点的评论数为 `0`，既有节点沿用正式节点的投影值。

## 7. Graph Mutation 一致性协议

### 7.1 预览

```text
校验 Admin 身份与 graph_id
→ 加载当前图
→ 验证 Organization 存在
→ 检查 base_revision
→ 构造最终内存图
→ 校验操作冲突、引用、属性和 DAG
→ 校验 Developer Profile 可分配
→ 返回 diff 和 resulting_revision
```

预览不加持久化锁，不分配正式 `ref`，不写数据库和审计。

### 7.2 正式提交

```text
校验 Admin 身份与 graph_id
→ 加载可见图并验证 Organization
→ 第一次查询 mutation_id
→ 锁定 Delivery Request
→ 第二次查询 mutation_id
→ 检查 base_revision
→ 构造并校验最终内存图
→ 校验 Developer Profile 可分配
→ 持久化 mutation plan
→ graph_revision + 1
→ 保存首次请求和结果
→ 追加 Audit Event
→ 提交事务
```

锁前、锁后两次幂等查询用于处理相同 `mutation_id` 的并发请求。相同 ID 和相同规范化请求体返回首次结果；相同 ID 对应不同请求体返回 `GRAPH_MUTATION_ID_CONFLICT`。

### 7.3 持久化顺序

Graph Mutation Store 在内部执行：

1. 软删除 Dependency Edge；
2. 软删除 Task Node；
3. 更新既有 Task Node；
4. 创建 Task Node；
5. 创建 Dependency Edge；
6. 更新 `graph_revision`；
7. 保存 Graph Mutation 请求和结果。

该顺序属于 Store 的 Implementation，不属于调用方 Interface。应用层不直接执行节点级 Repository CRUD。

## 8. 数据库职责

数据库负责：

- 主键、外键和复合外键；
- Delivery Request 与 Task Group 属于同一 Organization；
- Dependency Edge 两端属于同一 Delivery Request；
- 禁止自环；
- 有效重复边限制；
- 枚举取值和局部唯一性；
- Revision、节点 `ref`、边 `ref` 和 Mutation ID 的永久唯一性；
- 每张图至多一个有效 Summary Node。

数据库不负责：

- DAG 无环；
- 必须存在 Summary Node；
- 所有节点汇聚到 Summary Node；
- 删除节点前显式删除边；
- Delivery Request 状态机；
- Admin 手动完成时检查普通节点状态。

基础任务图模型由 `000006_add-task-graph-model` migration 建立。`000009_add-task-graph-draft`
增加 `task_graph_drafts`：以 `delivery_request_id` 为主键，因此每张图最多只有一份管理员草稿；
草稿只保存当前净 `Graph Mutation` 和它基于的正式图 revision，不保存完整图、副本 revision 或独立审计历史。

打开编辑页只读取正式 Task Graph 和可选草稿，不会自动创建草稿。管理员首次保存时通过 upsert
创建草稿，后续保存覆盖同一份草稿。预览会把草稿 Mutation 应用到当前正式图并执行完整领域校验；
发布会校验 `base_graph_revision`，在同一事务中写入正式 Graph Mutation、增加正式图 revision、
写入既有 Mutation 审计并删除草稿。

`000010_add-task-node-comment-count` 在 `task_nodes` 增加 `comment_count`，并从已有评论回填
初始值。该字段是 Task Discussion 维护的派生投影，不属于 Graph Mutation 可编辑属性。
Task Graph 将其输出为 `metadata.comment_count`；计数变化不修改节点业务 `updated_at` 或
`graph_revision`。

`000011_add-task-node-developer-assignments` 新增 `task_node_developer_assignments` 关联表，
把已有单负责人数据回填后移除 `task_nodes.assignee_developer_profile_id`。负责人变更继续作为
节点属性通过 Graph Mutation 整体替换，不新增独立指派接口。

## 9. 事务与 Adapter

平台提供同一个物理 PostgreSQL 事务，但每个 Module 只接收收窄后的事务 Interface：

- Delivery Request：`organizationAccess`、`deliveryRequests`、`audits`；
- Task Graph：`organizationAccess`、`developerEligibility`、`taskGraphs`、`audits`；
- Task Discussion：`organizationAccess`、`taskDiscussions`、`audits`。

运行时只提供 PostgreSQL Adapter，并使用绑定到同一事务连接的数据库 Provider。Service 测试
按场景 mock 所需 port，HTTP 测试注入 mock Service；不再为测试维护平行的内存事务和完整
Repository 实现，也不维护跨模块的大型 Hub Transaction 契约测试。

## 10. HTTP 接口

Module 拆分不改变公开接口。

### 10.1 Hub User

| 方法             | 路径                                                                 | 能力                        |
| ---------------- | -------------------------------------------------------------------- | --------------------------- |
| `GET` / `POST`   | `/api/v1/organizations/{id}/task-groups`                             | 查询或创建普通分组          |
| `PATCH`/`DELETE` | `/api/v1/task-groups/{id}`                                           | 重命名或删除普通分组        |
| `GET` / `POST`   | `/api/v1/organizations/{id}/delivery-requests`                       | 查询或创建 Delivery Request |
| `GET`            | `/api/v1/delivery-requests/{id}`                                     | 读取当前快照                |
| `PUT`            | `/api/v1/delivery-requests/{id}/task-group`                          | 移动分组                    |
| `GET` / `POST`   | `/api/v1/delivery-requests/{id}/revisions`                           | 查询或追加 Revision         |
| `GET`            | `/api/v1/delivery-requests/{id}/revisions/{revisionNumber}`          | 读取指定 Revision           |
| `GET`            | `/api/v1/delivery-requests/{id}/task-graph`                          | 读取当前 Task Graph         |
| `GET` / `POST`   | `/api/v1/delivery-requests/{id}/task-graph/nodes/{nodeRef}/comments` | 查询或创建节点评论          |

### 10.2 Admin User

| 方法     | 路径                                                                     | 能力                                                       |
| -------- | ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `GET`    | `/api/v1/admin/delivery-requests`                                        | 查询全部 Delivery Request；支持按任务 ID、用户 ID 精确筛选 |
| `GET`    | `/api/v1/admin/delivery-requests/{id}`                                   | 读取当前快照                                               |
| `PATCH`  | `/api/v1/admin/delivery-requests/{id}`                                   | 手动更新状态                                               |
| `GET`    | `/api/v1/admin/delivery-requests/{id}/revisions`                         | 查询 Revision 历史                                         |
| `GET`    | `/api/v1/admin/delivery-requests/{id}/revisions/{revisionNumber}`        | 读取指定 Revision                                          |
| `GET`    | `/api/v1/admin/delivery-requests/{id}/task-graph`                        | 读取 Task Graph                                            |
| `GET`    | `/api/v1/admin/delivery-requests/{id}/task-graph/draft`                  | 读取当前管理员草稿；不存在时返回 404                       |
| `PUT`    | `/api/v1/admin/delivery-requests/{id}/task-graph/draft`                  | 首次保存时创建草稿，之后覆盖当前草稿                       |
| `POST`   | `/api/v1/admin/delivery-requests/{id}/task-graph/draft/preview`          | 预览草稿应用后的有效 Task Graph                            |
| `POST`   | `/api/v1/admin/delivery-requests/{id}/task-graph/draft/apply`            | 原子发布草稿并删除草稿                                     |
| `DELETE` | `/api/v1/admin/delivery-requests/{id}/task-graph/draft`                  | 放弃当前草稿                                               |
| `POST`   | `/api/v1/admin/delivery-requests/{id}/task-graph/mutation-previews`      | 预览 Graph Mutation                                        |
| `POST`   | `/api/v1/admin/delivery-requests/{id}/task-graph/mutations`              | 提交 Graph Mutation                                        |
| `GET`    | `/api/v1/admin/delivery-requests/{id}/task-graph/mutations/{mutationId}` | 查询首次执行结果                                           |

## 11. 测试策略

### 11.1 Domain

- 初始图缺少唯一 Summary Node；
- 同一实体出现冲突操作；
- 删除节点但未显式删除关联边；
- 环路、未汇聚节点、非法 Summary 属性和非法引用。

### 11.2 Graph Mutation Module

- 预览不写数据库；
- 首次提交只增加一次 revision；
- 相同 `mutation_id` 和相同请求体重放首次结果；
- 相同 `mutation_id` 和不同请求体冲突；
- 过期 `base_revision` 冲突；
- 不存在或已删除 Developer Profile 被拒绝；
- 打开编辑页不会创建草稿，首次保存才 upsert 草稿；
- 草稿预览返回应用 Mutation 后的完整有效图；
- 草稿基于过期 revision 时预览和发布均冲突；
- 草稿发布、正式 Mutation、审计和草稿删除处于同一事务；
- 持久化或审计失败时整次事务回滚。

### 11.3 HTTP 与契约

- Hub User 与 Admin User 路由身份不能互换；
- Delivery Request 创建、修订和读取历史；
- 删除分组后需求回到默认分组；
- Admin 手动完成无需普通节点全部完成；
- Graph Document 不暴露数据库 UUID；
- 评论权限和正序分页；
- 评论创建与计数投影原子更新，任务图读取投影而不扫描评论正文；
- OpenAPI 在 Module 拆分前后保持兼容。

## 12. 后续演进约束

- Agent 自动分析必须调用 Delivery Request Module 的状态能力，不能直接更新表；
- Agent 生成候选图仍通过 Graph Mutation Module 提交；
- 执行中改图审批应包围 Graph Mutation Interface，不复制其持久化流程；
- Developer Profile 分配规则只扩展 Developer Eligibility；
- 评论附件、回复和提及只扩展 Task Discussion Module；
- 不重新建立聚合所有能力的 `TaskService` 或宽 `TaskRepository`。

## 13. 迭代记录

### 2026-10-19 / 数据库驱动 MVP

- 建立 Task Group、Delivery Request、Revision、Task Node、Dependency Edge、Graph Mutation 和 Task Node Comment；
- 实现 Hub/Admin API、OpenAPI、PostgreSQL Adapter 和测试用 port mock；
- 实现 Graph Mutation revision、幂等、预览和事务审计。

### 2026-10-19 / Module 深化

- 将宽 `TaskService` 拆成 Delivery Request、Task Graph 和 Task Discussion 三个并列 Module；
- Graph Mutation Module 接管规划、revision、幂等、持久化顺序和审计协作；
- 将节点级写入收口为接收完整 mutation plan 的 Graph Mutation Store；
- 用 Organization Access 替代 Task System 对 `OrganizationRepository` 的直接依赖；
- 用 Developer Eligibility 替代 Task Repository 对 Developer Profile 表的查询；
- 为三个 Module 提供收窄的事务 Interface；
- 保持数据库 migration、HTTP 路径、请求响应和错误码不变。
