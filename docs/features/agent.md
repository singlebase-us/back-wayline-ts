# Agent 需求分析与交付版本审批

> 工作流详细设计：[N8N-like Delivery Request 版本与审批工作流](../sdd/sdd-n8n-like-workflow.md)
>
> Agent 接入与鉴权：[Agent CLI 接入与鉴权](../sdd/sdd-agent-cli-auth.md)
>
> Hub CLI API：[Hub CLI API 设计](../sdd/sdd-cli-api.md)
>
> CLI 命令与 Skill 设计由外部仓库 `skill-wayline` 维护（`README.md` 与 `skills/*/SKILL.md`）；
> 早期 Go CLI 的 `wayline-cli-deprecated/docs/sdd-cli-tools.md` 只作历史参考。
>
> **协议前置：**[`graph-document/v3`](../contracts/task-graph/graph-document.v3.schema.json) 与 [`task-graph-version/v1`](../contracts/task-graph/task-graph-version.v1.schema.json) 是 Agent、Skill、CLI 与 Hub 之间所有 Task Graph 通信的权威基础。任何 Agent 接入都必须按 [Task Graph 协议契约](../contracts/task-graph/README.md) 读取和生成任务图，不得自定义平行格式。

> **运行边界：**第一版只使用本地 Skill + CLI。`apps/ai-worker` 已废弃但暂时保留，当前不保存
> Agent Analysis、Conversation 或 Model Run，也不执行服务端模型推理。

用户、Agent 和管理员通过一个共享工作区维护 Delivery Request 及其 Task Graph。Hub User 和管理员的
在线交互编辑采用单编辑租约；User CLI 和 Admin CLI 都在本地离线生成，通过
`expected_current_version_id` 乐观并发一次性提交，不取得租约。每次保存产生不可变完整 Version，
正式数据只在 User 和 Admin 确认同一个候选 Version 后更新。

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
- 取得编辑租约后直接编辑、保存或恢复共享工作区 Version；
- 通过 Agent 间接生成新的工作区版本；
- 查看候选 Version 与正式 Version 的 Diff；
- 确认候选 Version 或要求修改。

### Agent

- 只读查看当前 Hub User 所属 Organization，并维护有权操作的 Task Group 与 Delivery Request；
- 根据对话生成候选 `task-graph-version/v1`；
- 基于读取到的 Current 离线生成，通过 `expected_current_version_id` 向 Hub 一次性提交不可变 Version；
- Current 已变化时放弃过期结果并基于最新版本重新生成；
- 按用户指令发起审批、代表当前 Hub User 批准或要求修改，以及撤回本人审批；
- 不代表 Admin 确认，也不能绕过双确认直接发布；
- 不建立独立分支。

### Admin

- 通过在线编辑器取得编辑租约后编辑共享工作区；Admin CLI 离线提交不取得租约；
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

## 6. 本地 Agent 与 Hub 边界

Agent 宿主保存自己的 Conversation 并在本地分析代码库。Wayline 不复制对话、思考过程或模型运行，
Agent 通过 CLI 走 Gateway 的 CLI 白名单复用 Hub User API，获得 Organization 和执行态只读，以及当前
Hub User 有权执行的任务分组、需求、Version 和 User 一侧审批能力。节点评论属于执行态，Agent 不能写入。
旧的 `/internal/v1/...` Hub Agent API 与 `HUB_AGENT_API_KEY` 属于已废弃 AI Worker 接入方案，只为兼容
暂时保留，当前产品不得使用。

代码库默认不上传 Wayline 服务端；CLI 只传输用户明确提交的最终 Task Graph、必要的业务字段和可选
代码证据摘要。Agent 宿主的代码访问能力与隔离由客户本地工具控制。

CLI 使用当前 Hub User 明确授权的受限凭证；Agent 不是独立身份，也不是 Organization Member。
Hub 将 Version 和审计归因到该 Hub User（`actor_type = user`）并记录 `request_id`；当前
`hub.audit_events` 没有调用渠道和 CLI Session 字段，`agent_cli` 渠道归因仍属未实现的设计。
Agent 不取得 Edit Lease，
提交 Version 时继续使用 `expected_current_version_id` 做乐观并发校验。Version 提交与发起审批是两个
独立动作；User 与 Admin 都批准精确 Candidate 后，Hub 才自动发布。
