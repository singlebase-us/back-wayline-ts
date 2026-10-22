# AI Worker（Deprecated）

> 状态：已废弃，当前产品不使用。

Agent 的对话、推理、并发执行和代码库分析已经移动到客户本地的 Agent 宿主，由 Wayline Skill
编排并通过 Wayline CLI 调用 Hub 面向 Agent 的 API。服务端不保存 Analysis、Model Run 或
Conversation，也不执行模型推理。

本目录暂时保留现有源码、migration、构建和部署兼容项，不作为新功能的实现位置。不得再向
AI Worker 增加业务依赖；后续清理应作为独立变更处理。

当前 Agent 接入与鉴权设计见
[`docs/sdd/sdd-agent-cli-auth.md`](../../docs/sdd/sdd-agent-cli-auth.md)。
