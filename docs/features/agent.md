# Agent 需求分析与交付版本审批

> 工作流详细设计：[N8N-like Delivery Request 版本与审批工作流](../sdd/sdd-n8n-like-workflow.md)
>
> AI 数据基础设施：[Agent 与 AI 数据基础设施](../sdd/sdd-agent.md)

用户、Agent 和管理员通过一个共享工作区维护 Delivery Request 及其 Task Graph。管理员交互编辑采用单编辑租约，Agent 离线生成后通过乐观并发一次性提交；每次保存产生不可变完整 Version，正式数据只在 User 和 Admin 确认同一个候选 Version 后更新。

## 1. 核心流程

```text
单一共享工作区
→ 自动保存不可变 Version
→ 选择一个 Version 创建 Change
→ User 和 Admin 确认同一个 Version
→ 发布为正式 Delivery Request 和 Task Graph
```

系统没有 Branch、Merge、Rebase、需求 Revision、图 Revision、Graph Mutation 或 User/Admin 私有草稿。

## 2. 参与者

### Hub User

- 通过对话或编辑器澄清需求；
- 通过 Agent 间接生成新的工作区版本；
- 查看候选 Version 与正式 Version 的 Diff；
- 确认候选 Version 或要求修改。

### Agent

- 根据对话生成候选 `task-graph-version/v1`；
- 基于读取到的 Current 离线生成，通过 `expected_current_version_id` 向 Hub 一次性提交不可变 Version；
- Current 已变化时放弃过期结果并基于最新版本重新生成；
- 不代表 User 或 Admin 确认；
- 不建立独立分支。

### Admin

- 在取得编辑租约后编辑共享工作区；
- 确认候选 Version 或要求修改；
- 直接维护负责人、排期、任务执行状态和内部优先级。

## 3. Current 与 Published

Delivery Request 保存两个版本指针：

```text
current_version_id     最新保存的工作区 Version
published_version_id   当前正式生效的 Version
```

两者可以不同。审批期间继续编辑只会产生新的 Current Version，不会改变正在审批的 Candidate Version。

## 4. Version 内容

Version 是 Task Graph 的完整快照，包括：

- 任务名称和描述；
- 预计工时和估算来源；
- 节点和依赖边。

Version 不包含 Delivery Request 标题和需求描述，也不包含负责人、排期、任务执行状态、内部优先级、评论或实际工时。标题和需求描述直接更新 Delivery Request，不创建 Version、不参与审批。发布 Version 时必须保留这些展示文本和开发执行信息。

## 5. Change 审批

Change 固定：

- `baseline_version_id`：提交时的正式版本；
- `candidate_version_id`：双方正在确认的不可变版本。

状态机：

```text
waiting_review
├── 双方确认 → applied
├── 要求修改 → changes_requested
└── 发起方撤回 → withdrawn

changes_requested
├── 提交新 Candidate → waiting_review
└── 发起方撤回 → withdrawn
```

更新 Candidate 必须清空双方旧确认。双方确认都指向当前 Candidate 后，系统在一个事务内把 `published_version_id` 切换到 Candidate；节点执行态不参与发布。

## 6. 对话和 AI 执行历史

每个 Delivery Request 绑定一个 AI Conversation Session。AI Schema 保存：

- 完整用户可见消息历史；
- 每条消息触发的 Agent Analysis；
- 实际 Model Run；
- 每次模型调用实际使用的上下文来源和内容 hash。

Hub Schema 保存 Version、Change、双确认、稳定 Node Identity、跨版本 Execution State 和审计。AI 和 Hub 之间不建立跨 Schema 外键。
