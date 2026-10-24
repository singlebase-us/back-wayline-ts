# Agent 与 AI 数据基础设施

> 状态：已废弃（历史方案，不作为实现依据）
>
> 版本：0.4
>
> 最后更新：2026-10-25
>
> **废弃说明：**Agent 的 Conversation、推理、并发执行与代码库分析已经移动到客户本地的
> Agent 宿主，通过 Skill 编排并调用 Wayline CLI。Wayline 当前不保存 Analysis、Model Run 或
> Conversation，也不使用 AI Worker 执行模型任务。`apps/ai-worker` 暂时保留但不得承载新功能。
> 当前接入和鉴权设计见 [Agent CLI 接入与鉴权](./sdd-agent-cli-auth.md)。
>
> Delivery Request 工作流：[N8N-like Delivery Request 版本与审批工作流](./sdd-n8n-like-workflow.md)
>
> 以下正文仅保留为历史决策记录。

## 1. 数据所有权

| 数据                                         | 所有者     |
| -------------------------------------------- | ---------- |
| Conversation Session 和完整消息历史          | AI Worker  |
| Agent Analysis、Model Run 和实际上下文来源   | AI Worker  |
| Delivery Request Version、Change 和双审批    | Hub Worker |
| 正式 Delivery Request、Task Graph 和执行细节 | Hub Worker |

AI 表中的 `delivery_request_id` 是 Hub 逻辑引用；Version 和 Change 作为模型上下文来源时通过 `context_build_items.source_id` 引用。它们都不建立跨 Schema 外键。

## 2. Conversation

每个 Delivery Request 绑定一个 `ai.conversation_sessions`。`delivery_request_id` 唯一，因此一个请求只有一段持续对话。

`ai.conversation_messages` 按 `(conversation_id, message_number)` 保存完整用户可见消息历史。User Message、Agent Message 和幂等键均为追加记录，不把对话正文复制到 Context 表。

## 3. Agent Analysis

每条需要 Agent 处理的用户消息创建一个 `ai.agent_analyses`：

```text
pending → running → succeeded
                  └→ failed

pending/running → cancelled
```

失败重试创建新 Analysis，并通过 `retry_of_analysis_id` 关联。一个 Conversation 同时最多有一个 `pending/running` Analysis。

成功结果：

- `message`：Agent 只产生用户可见回复；
- `delivery_request_version`：Agent 同时产生候选 `task-graph-version/v1`。

AI 调用 Hub 的幂等接口创建 Version，Hub 通过 `source_agent_analysis_id` 唯一索引防止重试产生重复 Version。Agent 创建 Version 不代表 User 或 Admin 已确认。

## 4. Model Run 与 Context

一个 Analysis 可以包含多个 `ai.model_runs`，每次实际模型调用一条记录。重试、工具调用前后的继续推理和不同用途调用均分开记录。

每个 Model Run 对应一个 `ai.context_builds`，保存：

- Context 构造策略及版本；
- 截止 Conversation Message Number；
- Token 预算和实际 Token；
- 是否截断；
- 最终渲染输入的 SHA-256。

`ai.context_build_items` 按顺序记录实际上下文来源：

- Prompt；
- Conversation Message；
- Delivery Request；
- Delivery Request Version；
- Delivery Request Change；
- Tool Result。

Context Item 保存来源、顺序、转换方式、Token 和内容 hash，不复制完整对话正文。

维护实际上下文来源是为了重现模型行为、解释不同运行结果、定位 Prompt/截断问题并准确归因 Token 成本；它不参与 Delivery Request 的业务版本控制。

## 5. 与 Hub 的协作

```text
User Message
→ Agent Analysis
→ 一个或多个 Model Run
→ Agent Message
→ 可选的候选 Version Payload
→ Hub 创建不可变 Delivery Request Version
```

AI 不直接写 Hub 数据库。调用失败时由 AI 应用任务以 Analysis ID 重试。系统不使用 Outbox/Inbox，因此接受没有事务级提交后必达保证，以换取更简单的基础设施。

Hub 的 Agent 内部工作区接口已实现，使用独立的 `HUB_AGENT_API_KEY` 鉴权，具体端点见工作流 SDD 第 14 节。
该内部接口属于已废弃的 AI Worker 接入方案，正被 CLI 链路取代：第一版 Agent 通过 `skill-wayline`
CLI 复用 Hub User API（`GET .../context` 与 `POST .../version-submissions`），不再调用
`/internal/v1/...`。新链路完成回归后内部接口与共享密钥会被移除，当前产品不得依赖。AI 对话、Analysis
队列和模型调用的运行时编排不属于本次 Hub 工作流实现。

旧 `agent-analysis-results` CRUD 代码和接口已移除，AI migration `000004` 删除该旧表；Prompt 版本管理继续保留。该迁移的 down 仅恢复旧表结构，不恢复历史数据。

所有 CLI 都在本地离线生成候选 Version，不取得 Hub Edit Lease。一次性提交时必须携带生成所基于的
`expected_current_version_id`；如果生成期间 Current 已变化，Hub 返回 409，不创建 Version 或移动
Current。Agent 必须重新读取并重新规划，不能把旧 Payload 自动变基到最新工作区。

## 6. 数据保留

- Conversation Message 和 Agent Analysis 默认长期保留；
- Model Run 的 Provider Response 是否长期保留由隐私和成本策略决定；
- Context Build 和 Item 长期保留元数据与 hash；
- 完整渲染 Prompt 不重复保存；
- Hub Version 的保留策略由工作流 SDD 定义。

## 7. 必测场景

- 一个 Delivery Request 不能创建两个 Conversation Session；
- Message Number 在 Conversation 内严格唯一；
- 同一个 Conversation 同时只有一个活跃 Analysis；
- Analysis 重试创建新记录，不覆盖旧失败记录；
- 一个 Analysis 重试创建 Hub Version 时保持幂等；
- Model Run 与 Context Build 一一对应；
- Context Item 顺序稳定且 hash 可复算；
- Agent 失败不改变 Delivery Request 生命周期或 Published Version；
- Agent 基于过期 Current Version 时不能覆盖人类保存结果。
