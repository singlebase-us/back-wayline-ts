# Wayline 服务工时产品需求文档

> 文档状态：已确认 0.5
>
> 更新时间：2026-11-03
>
> 说明：本文细化 [工作台 PRD](./prd.md) 第 7 节"工时与订阅"。带有"待拍板"的内容尚未成为开发承诺；
> 其余内容是已确认的规则和基于当前 Hub Worker 实现的推荐方案。

## 1. 背景与目标

Wayline 以订阅制向客户提供技术服务，商业示例为"每周 30 小时工时"。第一版服务工时需要：

1. 为每个 Organization 维护一份服务点数（Service Point）余额；
2. 由 Admin User 以 Task Node 为单位人工扣除工时，系统不自动扣除；
3. 按工作日与周末区分计费倍率；
4. 保证每一次充值、扣除和补发都可追溯。

第一版不做订阅套餐（Plan）、计费周期、额度结转、支付和开票。"每周 30 小时"在第一版中由 Admin
人工充值点数实现，不由系统按周期自动发放。

## 2. 计量单位

虽然产品语言使用"工时"（任务通常以小时估算和沟通），但系统中**最小不可分割的单位是分钟**：

- 1 Service Point = 1 分钟；
- 所有工时、预估、扣除和余额都以整数分钟存储与计算，不存在小数分钟；
- 前端可以把分钟换算成"x 小时 y 分钟"展示，但接口始终收发整数分钟。

## 3. 术语

| 术语                  | 含义                                                                        |
| --------------------- | --------------------------------------------------------------------------- |
| Service Point Account | 一个 Organization 的服务点数账户，保存当前余额                              |
| Service Point Ledger  | 只追加的点数流水，记录充值、扣除和调整；余额是流水之和                      |
| Task Deduction        | Admin 针对一个 Task Node 发起的一次工时扣除                                 |
| 任务额度 X            | Task Node 在正式版本（Published Version）中的预估分钟数 `estimated_minutes` |
| 扣除工时 Y            | 一次 Task Deduction 填写的实际工作分钟数                                    |
| 计费类型              | 一次扣除所属的时段类型，枚举值 `workday` 或 `weekend`                       |
| 扣除点数              | 扣除工时 Y 按计费类型的倍率折算后，从账户余额中扣掉的点数                   |

## 4. 绑定主体：点数绑定 Organization

服务点数账户绑定 **Organization**，不绑定 Hub User 账号。

| 判断依据       | 当前系统事实                                                                     |
| -------------- | -------------------------------------------------------------------------------- |
| 购买主体       | 客户是小公司，Organization 是客户协作空间，有唯一 Owner                          |
| 工作归属       | Delivery Request 与任务图都属于 Organization，扣除以 Task Node 为单位            |
| 账号归属不唯一 | 一个 Hub User 可以加入多个 Organization，余额挂在账号上时无法确定扣减哪一份      |
| 人员流动       | Collaborator 通过邀请加入、后续可能被移除，余额挂在账号上会随人员离开而丢失      |
| 执行者不是账号 | 实际干活的是 Developer Profile，它不是登录身份；Admin User 只作为审计 Actor 记录 |

扩展预留：账户是独立表，通过 `organization_id` 关联组织，不在 `hub.organizations` 上增加余额字段。
若未来一家公司需要多个 Organization 共用余额，再在 Organization 之上引入 Billing Account。

## 5. 充值

第一版没有订阅套餐，余额只通过 Admin 人工充值增加：

- Admin 为指定 Organization 充值正整数点数，并填写备注（例如"2026-11-02 当周 30 小时"即 1800 点）；
- 每次充值写入一条 `grant` 流水；
- 充值不区分工作日与周末，充值的点数就是到账的点数。

## 6. 扣除规则

### 6.1 扣除方式

工时扣除**全部由人工发起**，系统在任何情况下都不自动扣除，包括任务完成、需求完成或版本发布。

Admin 以 Task Node 为单位发起扣除，每次填写：

- 扣除工时 Y（整数分钟）；
- 计费类型：`workday` 或 `weekend`；
- 备注（可选）。

### 6.2 任务额度约束

设 Task Node 在正式版本中的预估分钟数为 X，该节点所有有效扣除的工时为 Y₁、Y₂、…，则：

- 每次扣除 `Y > 0`；
- 累计扣除 `sum(Y) ≤ X`，校验时包含本次扣除；
- 约束按**扣除工时 Y（原始分钟数）**计算，与计费类型和倍率无关；
- 扣除一经写入不可撤销，始终计入 `sum(Y)`（见 6.5）。

X 取自 `delivery_requests.published_version_id` 指向的 Version 中该节点的 `estimated_minutes`。这个预估
经过 Hub User 与 Admin 双确认，因此客户被扣除的工时不会超过双方确认的预估。

以下情况不允许扣除：

- 节点不在当前正式版本中（包括只存在于 Current 工作区、或已在新正式版本中删除的节点）；
- 节点是 Summary Node；
- 节点的 `estimated_minutes` 为 `null`；
- 剩余额度 `X − sum(Y)` 小于本次 Y。

### 6.3 计费倍率

倍率是服务端常量，Admin 只能提交枚举值，不能提交倍率数字：

| 计费类型  | 倍率 | `multiplier_bp` |
| --------- | ---- | --------------- |
| `workday` | 1.0  | 10000           |
| `weekend` | 1.5  | 15000           |

- 计费类型由 Admin 根据实际工作时间自行选择，服务端不根据日期或时区推断；
- 倍率以基点整数表示，避免浮点误差：`multiplier_bp = 15000` 表示 ×1.5；
- 扣除点数 `points = ceil(Y × multiplier_bp / 10000)`。例如周末 Y = 60 扣 90 点；周末 Y = 1 扣 2 点；
- 每条扣除流水快照 `rate_type` 与 `multiplier_bp`。日后修改常量不影响已经发生的扣除。

### 6.4 余额约束

余额不足时拒绝扣除，余额不能为负：

- 本次扣除点数大于当前余额时返回业务错误，不写入任何流水；
- Admin 需要先充值，再重新发起扣除；
- 负数 `adjustment` 同样不能让余额小于 0。

### 6.5 误扣处理与调整

不提供冲正（撤销某条扣除）的能力：

- **误扣**：扣除登记错误时，由 Admin 人工补发点数，写入一条 `grant` 流水，备注说明补发原因和对应的误扣；
- **补发只恢复余额，不恢复任务额度**：误扣的 Y 仍计入该节点的 `sum(Y)`，继续占用 X；
- **调整**：不对应任何 Task Node 的点数修正（例如多充值了需要扣回）写入 `adjustment` 流水，点数可正可负，
  必须填写备注；
- 所有流水只追加，不更新、不删除。

### 6.6 正式版本变化

正式版本可以通过新的双确认 Change 更新，节点的 X 可能变大、变小，节点也可能被删除。

**已确认：扣除跟随节点身份累计，上限始终取当前正式版本的 X。**

扣除记录挂在 `task_node_identities`（跨版本稳定的节点身份）上，而不是挂在某个 Version 上。无论正式版本
更新多少次，同一个节点的 `sum(Y)` 都是该节点全部有效扣除之和，并与**当前**正式版本的 X 比较：

| 新版本中的变化      | 处理                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------- |
| X 变大              | 剩余额度随之变大，在同一节点上继续扣                                                     |
| X 变小但仍 ≥ sum(Y) | 剩余额度随之变小，在同一节点上继续扣                                                     |
| X 变小且 < sum(Y)   | 已发生的扣除保持有效，不撤销；剩余额度显示为 0，不能继续扣；视图中标记"已扣超出当前预估" |
| X 变为 `null`       | 不能继续扣，历史扣除保持有效                                                             |
| 节点被删除          | 不能继续扣，历史扣除仍然可查；节点在后续版本中恢复时，按恢复后的 X 继续累计              |

不采用"按版本分开计算额度"（每个版本的 X 各自独立累计）：同一节点每发布一次新版本就会得到一份新额度，
可以在同一份工作上重复扣除，违背 `sum(Y) ≤ X` 的本意。

真正新增的工作范围应作为新的 Task Node 进入新版本，获得自己的 X；只有对同一份工作重新估算时，才修改
已有节点的 X。

不阻止 X 低于已扣总量的 Change 发布：任务图的范围协商不应被计费状态卡住。Admin 本身是 Change 的
确认方之一，建议在 Admin 查看候选 Diff 时，对"新 X 低于已扣总量"的节点给出提示，由 Admin 决定是否
确认，以及是否需要人工补发点数。

### 6.7 适用的需求状态

Delivery Request 的所有状态（`planning`、`developing`、`completed`）均允许扣除，只要节点满足 6.2 的条件。

### 6.8 客户确认

扣除不需要客户确认，也不设申诉流程。扣除在 Admin 提交后立即生效，客户通过余额与流水只读查看。

## 7. 并发与一致性

- 充值、扣除和调整都在同一事务中完成：校验、写流水、更新账户余额、追加审计；
- 事务内先对 `service_point_accounts` 中该组织的行执行 `SELECT … FOR UPDATE`。同一组织的所有点数写入
  因此被串行化，余额和 `sum(Y)` 校验不会被并发写入绕过；
- 账户行在首次写入时通过 `INSERT … ON CONFLICT (organization_id) DO NOTHING` 按需创建；读取时没有
  账户行视为余额 0；
- 写入请求携带 `expected_lock_version`（与现有 Task Execution、Delivery Request 的乐观并发一致）。客户端
  超时重试时，如果上一次已经成功，lock_version 已变化，请求返回 409，不会重复扣除；
- 余额字段是流水之和的缓存，与流水在同一事务中更新。

## 8. 权限与可见性

| 操作                     | Admin User | Owner                   | Collaborator            | Agent CLI（代表 Hub User） |
| ------------------------ | ---------- | ----------------------- | ----------------------- | -------------------------- |
| 充值、扣除、调整         | 可以       | 不可以                  | 不可以                  | 不可以                     |
| 查看组织余额与流水       | 可以       | 可以（校验 Membership） | 可以（校验 Membership） | 可以（只读，加入白名单）   |
| 查看节点的 X、已扣、剩余 | 可以       | 可以（校验 Membership） | 可以（校验 Membership） | 可以（只读，加入白名单）   |

所有写入追加 `hub.audit_events`，实际操作的 Admin User 是 Actor。

## 9. Agent 估算公平性

开放 CLI 只读接口后，客户本地 Agent 能读到组织的剩余点数。由于任务额度 X 就是 Agent 参与估算、经双确认
写入正式版本的 `estimated_minutes`，而 X 又是扣除上限，剩余点数一旦影响估算，就会出现两种不公平：

- 为了"塞进"剩余点数而压低估算，导致 X 不足以覆盖实际工作；
- 因为余额充足而放宽估算，导致可扣上限虚高。

因此 `skill-wayline` 必须明确：**剩余点数不得作为任务工时估算的任何输入或调整因素。**

### 9.1 Skill 改动要求

- `wayline-estimate`：
  - 估算流程中不得调用 10.4 中的任何服务点数接口对应的命令（账户余额、流水、扣费记录、额度使用情况）；
  - 用户或上下文主动提供余额时，不得据此修改任何任务估算、拆分粒度或任务范围，也不得建议"为了不超出余额"而删减、合并或推迟任务；
  - 现有 `references/estimation-method.md` 已规定"估算时不查阅订阅工时、剩余容量或目标总量"，需要把服务点数余额明确列入；
  - 现有第 6 步允许在估算完成后把总量与"当前周期剩余工时"对照并提示超额。服务点数上线后，这一步不得读取服务点数余额，只能使用用户主动提供的团队周容量；
- 读取余额的能力放在只读查询类 Skill（如 `wayline-workspace` 或 `wayline-execution`）中，仅在用户明确询问余额时使用；
- `wayline-review` 审阅候选版本时，同样不得以余额为理由要求修改估算。

### 9.2 服务端配合

- 服务点数接口的响应不与 `delivery-request context`（估算的一致性读取入口）合并，避免 Agent 在估算时被动拿到余额；
- 余额是独立的只读 CLI 命令，不嵌入任务图或 Version 相关命令的输出。

## 10. 后端接入方案

### 10.1 归属

在 Hub Worker 中新增 `service-point` module，暂不拆分新 Worker。扣除需要与 Organization 访问校验、
Delivery Request 正式版本、Task Node Identity 和审计在同一事务中完成，而这些都由 Hub 拥有。

### 10.2 改动点

| 位置                                                                   | 改动                                                                                                     |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `migrations/hub/000010_service_point.{up,down}.sql`                    | 新增 10.3 中的两张表；修改 `audit_events_resource_type_check`，加入 `service_point_ledger_entry`         |
| `apps/hub-worker/src/module/service-point/`                            | 按 domain / app / service / controller / infra 分层；倍率常量、点数计算和额度校验放在 domain，写成纯函数 |
| `apps/hub-worker/src/module/shared/app/transaction.ts`                 | 新增 `ServicePointRepositories`（organizationAccess、deliveryRequests、workflow、audits 与本模块 store） |
| `apps/hub-worker/src/platform/database/hub-repositories.ts`            | 装配本模块 Postgres store                                                                                |
| `apps/hub-worker/src/platform/bootstrap/app.ts`、`default-services.ts` | 装配 Service 与 Router                                                                                   |
| `apps/hub-worker/CONTEXT.md`                                           | 补充第 3 节术语                                                                                          |
| Task Execution 文档（可选）                                            | 为每个节点增加 `deducted_minutes` 与 `remaining_minutes`，与预估对照                                     |
| Admin 候选 Diff（可选）                                                | 对新 X 低于已扣总量的节点给出提示（见 6.6）                                                              |
| CLI 访问声明                                                           | 10.4 中 Hub User 的五个只读 GET 接口在接口上声明对 CLI 开放                                              |
| `skill-wayline`（外部仓库）                                            | `wayline-cli` 新增只读余额命令；按第 9 节修改 Skill                                                      |

### 10.3 数据模型

设计原则：业务代码已经把守的规则（枚举取值、点数正负、余额不为负、节点归属、`sum(Y) ≤ X`）只在
domain / service 层校验，不再在数据库层重复设置外键或 `CHECK`。数据库只保留主键、非空和查询所需的索引。
仅用于追溯的快照（扣除时的正式版本、X、扣后余额）写入 `audit_events.changes`，不占用流水表的列。

```sql
hub.service_point_accounts
  -- organization_id UUID PRIMARY KEY
  -- balance_points INTEGER NOT NULL DEFAULT 0
  -- lock_version INTEGER NOT NULL DEFAULT 0
  -- created_at, updated_at

hub.service_point_ledger_entries
  -- id UUID PRIMARY KEY
  -- organization_id UUID NOT NULL
  -- kind VARCHAR(32) NOT NULL          -- grant | adjustment | task_deduction
  -- points INTEGER NOT NULL            -- 有正负：入账为正，扣除为负
  -- delivery_request_id UUID           -- 仅 task_deduction
  -- task_node_id UUID                  -- 仅 task_deduction，task_node_identities.id
  -- work_minutes INTEGER               -- 仅 task_deduction，Y
  -- rate_type VARCHAR(32)              -- 仅 task_deduction，workday | weekend
  -- multiplier_bp INTEGER              -- 仅 task_deduction，扣除时的倍率
  -- note TEXT NOT NULL DEFAULT ''
  -- actor_admin_user_id UUID NOT NULL
  -- created_at
```

索引：

- `(organization_id, created_at DESC, id DESC)`：组织流水分页；
- `(delivery_request_id, created_at DESC, id DESC) WHERE delivery_request_id IS NOT NULL`：需求扣费记录分页；
- `(task_node_id, created_at DESC, id DESC) INCLUDE (work_minutes) WHERE task_node_id IS NOT NULL`：节点扣费记录
  分页与节点 `sum(Y)` 汇总。

唯一需要改动的既有约束是 `audit_events_resource_type_check`：它是已有的数据库约束，不扩展就无法写入
`service_point_ledger_entry` 审计。

### 10.4 接口

资源划分：账户（每个组织一个）、流水（组织下的集合）、扣费记录（挂在任务节点下，可按需求汇总）、
额度使用情况（每个需求一份的只读视图）。路径为 Hub 内部路径，客户端经 Gateway 访问时加 `/hub` 前缀；
Admin 版本位于 `/api/v1/admin` 下，与 Hub User 版本使用独立 Router。

| #   | 方法 | 路径（`/api/v1` 之后）                                                | Admin | Hub User | 说明                                                                             |
| --- | ---- | --------------------------------------------------------------------- | ----- | -------- | -------------------------------------------------------------------------------- |
| 1   | GET  | `/organizations/{id}/service-point-account`                           | ✓     | ✓        | 余额与 `lock_version`；无账户行时余额 0、`lock_version` 0                        |
| 2   | GET  | `/organizations/{id}/service-point-entries`                           | ✓     | ✓        | 组织流水分页，可按 `kind` 过滤                                                   |
| 3   | POST | `/admin/organizations/{id}/service-point-entries`                     | ✓     |          | 充值或调整：`{ kind: grant \| adjustment, points, note, expected_lock_version }` |
| 4   | POST | `/admin/delivery-requests/{id}/task-graph/nodes/{nodeRef}/deductions` | ✓     |          | 扣除：`{ work_minutes, rate_type, note?, expected_lock_version }`                |
| 5   | GET  | `/delivery-requests/{id}/task-graph/nodes/{nodeRef}/deductions`       | ✓     | ✓        | 节点扣费记录分页；节点已从正式版本删除时仍可查询                                 |
| 6   | GET  | `/delivery-requests/{id}/deductions`                                  | ✓     | ✓        | 需求扣费记录分页                                                                 |
| 7   | GET  | `/delivery-requests/{id}/service-point-usage`                         | ✓     | ✓        | 正式版本各 task 节点的 X、已扣、剩余、已扣点数与是否可扣，附账户信息             |

约定：

- 列表接口沿用 cursor 分页（`limit` 1–100、`cursor`），按 `created_at DESC, id DESC` 排序，返回 `{ items, next_cursor }`；
- 流水与扣费记录对外暴露 `node_ref`，不暴露 `task_node_id`；`actor_admin_user_id` 只在 Admin 版本返回；
- 扣费记录接口只返回 `task_deduction`；充值与调整只出现在组织流水中；
- 写接口返回最新账户与本次流水，扣除额外返回该节点扣除后的额度；
- Hub User 接口校验 Organization Membership，资源不存在、不属于该组织或非成员统一返回 404；
  1、2 的组织 ID 已在路径中，不需要额外参数；3、4 不对 CLI 开放。

返回值约定：

- 流水与扣费记录的 `points` 带符号：充值为正，扣除为负，调整可正可负；`service-point-usage` 中的
  `deducted_points` 与 `totals.deducted_points` 以正数表示已扣点数；
- `service-point-usage` 的 `nodes` 只列出当前正式版本的 task 节点，`totals.deducted_*` 统计该需求全部扣除
  （含已删除节点），因此可能大于各行之和；`totals.estimated_minutes` 只统计 `nodes`；
- 每个节点的 `not_deductible_reason` 为 `no_estimate`（预估为空）、`quota_exhausted`（累计扣除已达到或
  超过当前预估）或 `null`（可继续扣除），与 `deductible` 一致。

错误码（新号段 `423xxx`）：

| 错误码   | HTTP | 含义                                                                                                                       |
| -------- | ---- | -------------------------------------------------------------------------------------------------------------------------- |
| `423001` | 400  | 请求不合法                                                                                                                 |
| `423002` | 401  | 未认证                                                                                                                     |
| `423003` | 403  | Actor 类型不允许                                                                                                           |
| `423004` | 404  | 组织、需求或节点不存在，或调用者不是组织成员                                                                               |
| `423005` | 409  | `expected_lock_version` 已过期                                                                                             |
| `423006` | 409  | 余额不足；`details` 带 `required_points` 与 `balance_points`                                                               |
| `423007` | 409  | 超出任务额度，`sum(Y)` 将超过 X；`details` 带 `estimated_minutes`、`deducted_minutes`、`remaining_minutes`、`work_minutes` |
| `423008` | 409  | 节点不可扣除：不在正式版本、是 Summary Node 或 X 为空                                                                      |

## 11. 决策记录

| 问题                               | 结论                                          |
| ---------------------------------- | --------------------------------------------- |
| 余额不足时是否允许扣除             | 拒绝扣除，余额不能为负（6.4）                 |
| X 变小或节点删除后已扣工时如何处理 | 跟随节点身份累计，上限取当前正式版本 X（6.6） |
| 哪些需求状态允许扣除               | 所有状态（6.7）                               |
| Collaborator 与 CLI 能否查看余额   | 都可以，只读（第 8 节）                       |
| 客户是否需要确认扣除               | 不需要（6.8）                                 |
| 扣错了是否支持冲正                 | 不支持，由 Admin 人工补发点数（6.5）          |
| Agent 能否参考余额估算             | 禁止（第 9 节）                               |

## 12. 后续阶段

- 订阅套餐与按周期自动发放点数（替代人工充值）；
- 额度结转与过期；
- 超额计费、支付或外部计费集成，必要时引入 Billing Account。
