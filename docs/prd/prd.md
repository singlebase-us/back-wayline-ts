# Wayline 工作台产品需求文档

> 文档状态：讨论稿 0.6
>
> 更新时间：2026-10-25
>
> 说明：带有“待拍板”的内容尚未成为开发承诺；其余内容用于描述当前已形成的产品共识。

第一版 MVP 仍以后端基础能力为主；Agent 第一版明确采用客户本地 Skill + CLI，不运行服务端模型，
不保存 Conversation、Analysis 或 Model Run。完整 Hub 页面不属于 MVP，但 CLI Device Flow 端到端
所需的浏览器激活页已作为例外交付。资源写权限按领域划分：Delivery Request 只能由
Hub User 创建和维护，正式任务图只由 User 与 Admin 双确认的 Change 发布，Agent 只能代表 Hub User
提交 Version 与 User 一侧审批。

## 1. 产品背景

Wayline 面向已经能够借助 AI/Coding Agent 自主开发产品、但缺少稳定技术团队的垂直业务创业者，提供持续的软件维护、迭代、安全、稳定性与技术兜底服务。

工作台用于解决服务交付过程中的三个核心问题：

1. 客户能够看到需求的拆分、预计工时、负责人和实时进度；
2. 交付团队能够认领、推进和同步任务，减少人工汇报成本；
3. Wayline 能够记录客户在订阅周期内的服务消耗，并让客户使用本地 Agent 辅助需求拆解和工时估算。

本产品不是客户项目的代码托管平台，也不是通用项目管理工具。MVP 首先服务 Wayline 自身的订阅制技术交付。

## 2. 产品组成

### 2.1 官网与定价页

本节描述后续产品组成，不属于第一版 MVP。

面向潜在客户展示：

- Wayline 的服务对象和服务边界；
- 服务方案、定价和包含的工时；
- 咨询或购买入口。

已确认的商业规则：订阅费只包含技术服务的人力成本。域名、云主机、CDN、第三方 SaaS 等费用由客户承担，相关资源原则上由客户自己的账号持有，Wayline 获得完成服务所需的管理权限。

### 2.2 Hub 工作台

Hub 是客户和交付团队共同使用的协作空间，承载组织、成员、任务图、进度、评论、开发者资料和后续的服务工时记录。

第一版不开发完整 Hub 页面。Hub User 可以通过 API 管理 Organization，并在任务阶段创建和维护
Delivery Request；正式任务图对 Hub User 只读。为完成 CLI 设备授权，User Web 提供最小激活页
（`front-wayline-user` 的 `/cli/activate`），
展示客户端、设备、当前用户和授权范围，并要求用户明确允许或拒绝；该页面不等同于完整 Hub 工作台。

### 2.3 管理后台

管理后台面向 Wayline 内部运营人员，用于管理开发者资料，以及后续可能需要的客户组织治理、账号处置和服务配置。

管理后台不是 Hub 内的组织 Owner 页面；两者使用不同的身份和权限模型。

第一版只提供 Admin User 使用的写 API，不开发管理后台页面。

## 3. 用户与身份

### 3.1 Hub User

Hub User 是购买或使用 Wayline 服务的小公司客户方用户，不代表 Wayline 内部交付人员。产品目标支持：

- 邮箱和密码注册；
- 邮箱和密码登录；
- 查看自己的基础资料；
- Google OAuth 登录（已交付）；
- GitHub OAuth 登录（已交付）。

### 3.2 Admin User

Admin User 是 Wayline 内部运营身份，与 Hub User 是两套独立的身份数据和凭据。相同自然人是否可以同时拥有两种身份，不由系统自动推断。

当前实现只有 Admin User 登录；管理员账号通过受保护的初始化命令创建，不提供公开注册接口。

管理员账号不提供公开注册，只能通过受控的初始化或后续内部账号管理流程创建。

### 3.3 Developer Profile

Developer Profile 是任务中可被指定为负责人的展示与 AI 估算实体，包含：

- 姓名；
- 头像；
- 个人介绍；
- 技术栈描述；
- 优势描述。

Developer Profile 由 Admin User 在管理后台维护。

Developer Profile 是独立业务实体，不关联 Admin User 或 Hub User，也不能被当作登录身份或权限主体。任务负责人只引用 Developer Profile；系统操作仍以实际登录的 Hub User 或 Admin User 记录审计信息。

## 4. 组织与成员

### 4.1 Organization

Organization 是 Hub 内的客户协作空间。每个 Organization：

- 有且只有一个 Owner；
- 创建时将创建者设为 Owner；
- 可以包含多个 Hub User；
- 状态为 `active`、`suspended` 或 `archived`；
- 新建时自动创建一个不可缺省的默认任务分组。

一个 Hub User 可以加入多个 Organization，在每个 Organization 中只能具有一个组织角色。

### 4.2 组织角色

MVP 组织角色：

| 角色         | 定义                               |
| ------------ | ---------------------------------- |
| Owner        | 组织唯一所有者，对组织治理负责     |
| Collaborator | 组织普通协作者，可参与日常任务操作 |

已知的权限差异：Collaborator 不得删除组织、移除成员或重命名组织。

Owner 和 Collaborator 都可以创建所在 Organization 的 Delivery Request，并持续追加或调整需求描述。他们可以取得短期排他租约后编辑共享工作区的 Task Node 和 Dependency Edge，但不能绕过 User/Admin 双确认直接修改正式任务图，也不能修改负责人、状态、评论和工时。

> 待拍板：除上述规则外，Owner 与 Collaborator 的完整权限矩阵仍未定义，尤其是成员移除、需求提交和服务用量查看。成员加入已由邮箱邀请确定：两者都可以发起邀请，邀请具有发起人排他性——列表只返回自己发出的邀请，重发与撤销只有发起人可以执行，受邀人经由邮件链接预览与接受。

### 4.3 成员加入

MVP 采用**定向邮箱邀请**：组织内的 Owner 与 Collaborator 针对一个具体邮箱发起邀请，后端签发一次性邀请码并通过
邮件送达，受邀者打开链接、登录或注册后接受，立即成为 Collaborator。邀请有效期 7 天，同一组织内同一邮箱只允许
存在一条待处理邀请，24 小时内有发起人和组织级配额。

规则要点：

- 邀请只能产出 Collaborator，不产生 Owner；
- 已经在组织内的人再次接受会失败，该邀请同时作废；
- 邀请码是唯一的准入凭证，邮箱只决定邮件发给谁，不用于校验“这个邮箱属于当前用户”；
- 未注册的人由前端在注册流程中携带邀请码，注册完成后回到接受流程；
- 数据模型保留独立的 Organization Membership，不把“成员”简化成 Organization 表上的字段。

邮件通过 Resend 投递，在邀请事务提交之后异步执行，投递结果写回邀请行的 `delivery_status`：
`queued`（发信配置不完整，只表示邀请已创建）、`sent`（邮件已发出）和 `failed`（发信失败或被 Resend
沙箱拒绝）。发信失败不回滚邀请，由发起人在 60 秒冷却后重发；重发会替换邀请码并使旧链接失效。
前端提示文案必须按 `delivery_status` 分支，不能在不配置发信时声称“邮件已发送”。

> 待拍板：成员移除与退出组织的规则；是否需要 Owner 直接添加已注册用户的后台入口。

设计细节见 [Organization 邮箱邀请设计](../sdd/sdd-organization-invitation.md)。

### 4.4 Owner 生命周期

> 待拍板：Owner 能否转让；Owner 能否退出组织；账号被禁用时组织如何继续管理；“删除组织”是软删除、归档还是物理删除。

建议 MVP 采用“Owner 不可直接退出，必须先转让；删除组织实际进入 archived 状态”的规则，以避免产生无主组织和不可恢复的数据丢失。

## 5. 任务图

### 5.1 核心概念

客户以 Hub User 身份在 Organization 内发布一个 Delivery Request。需求经过 Agent 分析和开发者确认后，系统将对应的正式交付计划表示为一张有向无环图（DAG）：

- 普通任务节点通过简短标题和非空描述表示可执行的工作单元；
- 节点之间的有向边表示依赖关系；
- 所有末端节点汇聚到一个系统创建的虚拟汇总节点；
- 虚拟汇总节点代表整个交付需求，并持久化到数据库；
- 不额外维护父子层级树，结构以 DAG 的节点和边为准。

为避免“任务”同时指整张图和单个节点，本文暂用以下术语：

| 术语             | 含义                                   |
| ---------------- | -------------------------------------- |
| Delivery Request | 客户提交并可持续修订的一项完整交付需求 |
| Task Node        | DAG 中的一个可执行任务节点             |
| Summary Node     | 每张图唯一、不可单独删除的虚拟汇总节点 |
| Dependency Edge  | 两个节点间的有向依赖                   |

依赖边方向固定为“前置节点指向后继节点”，Summary Node 是所有末端任务最终指向的唯一汇总终点。

### 5.2 Delivery Request 属性

Delivery Request 只能由具有目标 Organization Membership 的 Hub User 创建，创建人取自可信身份，不允许由请求体指定或由 Admin User 代替创建。至少包含：

- ID；
- 标题；
- 当前需求描述；
- 所属 Organization；
- 所属任务分组；
- 创建 Hub User；
- 当前状态；
- 创建时间；
- 更新时间。

需求允许客户持续追加和调整。第一版把可回溯的历史放在任务图侧：每次编辑产生不可变 Delivery Request
Version 快照；需求标题与描述作为展示文本直接更新当前 Delivery Request，携带 `expected_lock_version`
做乐观并发，不建立独立的需求修订历史表。若产品后续要求需求文本本身可回溯，需要单独定义修订契约。

Delivery Request 状态如下：

| 状态值       | 产品含义                     |
| ------------ | ---------------------------- |
| `planning`   | 需求与任务图仍在规划、审批   |
| `developing` | 正式交付计划已确认并进入开发 |
| `completed`  | 需求对应的交付工作已经完成   |

状态转换由 Delivery Request 领域服务控制。Admin User 可以在三种状态之间手动切换；重复设置当前状态
幂等成功。候选 Version 被双确认发布时，请求自动从 `planning` 推进到 `developing`。本地 Agent 思考和
代码库分析不由 Wayline 调度，不能把 CLI 是否在线或模型是否正在运行当作服务端事实，因此服务端不保存
`agent_analyzing`、`analysis_failed` 这类以 Agent 运行态为语义的状态；需求信息不足通过 Change 的
`changes_requested` 表达，而不是新增状态。`completed` 由 Admin User 手动确认，不根据普通 Task Node 的
完成情况自动进入，也不要求所有普通节点已经完成，并允许重新打开。完成后的重开规则、
附件、期望完成时间、实际总工时和订阅周期归属仍待确认。

### 5.3 Task Node 属性

普通 Task Node 至少包含：

- ID；
- 标题；
- 状态；
- 优先级；
- 负责人；
- 计划开始时间；
- 预计工时；
- 创建时间。

当前拟定状态：`待开始`、`设计中`、`实现中`、`已完成`。

> 待拍板：原始描述同时存在“状态”和“是否完成”，两者信息重复。建议只保留状态，并由 `已完成` 推导完成与否；另需决定是否加入 `阻塞`、`已取消` 状态。

任务负责人引用 Developer Profile，不因资料中的姓名或其他信息与登录用户相似而建立身份关联。

> 待拍板：负责人是单人还是多人，以及是否允许为空。

> 待拍板：预计工时的单位、精度和含义。建议以分钟存储、小时展示，并区分 AI 初始估算与人工确认值。

Summary Node 不参与实际执行，不应拥有状态、优先级、负责人、计划开始时间或预计工时等执行属性。

### 5.4 图结构变更

任务图创建后允许新增节点、删除节点和调整依赖边。每次结构变更后必须满足：

- 图中不存在环；
- Summary Node 始终存在且全图唯一；
- Summary Node 不可单独删除；
- 删除整个 Delivery Request 时，删除或归档其完整任务图；
- 所有未被其他普通节点依赖的末端节点最终指向 Summary Node。

Hub User 对正式任务图和执行态只读，不能发表执行评论。Hub User 可以通过排他租约编辑 Current 工作区并保存不可变 Version；只有 User 与 Admin 确认同一 Candidate 后，该 Version 才成为正式任务图。

DAG 完整性属于业务层契约。任务图应用服务必须在同一事务内校验无环、唯一 Summary Node、末端节点汇聚和软删除一致性，再持久化图结构。数据库只负责外键、同一 Delivery Request 内连边、禁止自环、重复边和局部唯一性等结构约束，不使用递归触发器实现 DAG 业务规则。

> 待拍板：删除已有评论、工时或进度记录的 Task Node 时，是禁止删除、软删除，还是保留历史快照。

> 待拍板：正在执行后是否仍允许任意改图；是否需要版本、变更记录或审核确认。

### 5.5 评论

评论属于 Task Execution，不属于客户协作写入。Hub User 和代表它的 Agent 只能读取评论，不能创建、
编辑或删除。Admin User 可以在 Task Node 下代表一个有效的 Developer Profile 创建执行评论；评论至少
记录 ID、Task Node、Developer Profile 作者、正文、创建时间和更新时间，删除使用软删除。实际执行写入
的 Admin User 只作为审计 Actor 记录，不是评论作者。

评论按创建时间正序展示，第一版使用扁平时间线，不设计回复树。评论不是 DAG 结构的一部分，也不会
直接修改 Delivery Request、Change 或正式任务图。`request_changes.feedback` 是审批状态命令的原因，
不建模为评论。

> 待拍板：Admin 评论是否允许编辑、删除、@成员和添加附件。

### 5.6 任务分组

任务分组使用扁平结构，每个 Delivery Request 必须且只能属于一个分组。新建 Organization 时自动创建一个不可缺省的默认分组，并为已有 Organization 回填默认分组。

默认分组通过 `is_default` 标识，名称存储为 `NULL`；前端根据 `is_default` 和当前语言显示“默认分组”等本地化文案。默认分组不能重命名或删除。Owner 和 Collaborator 都可以创建、重命名和删除普通分组，也可以在分组之间移动 Delivery Request。删除普通分组时，系统必须在同一事务中把其中所有 Delivery Request 移入该 Organization 的默认分组，再软删除该分组。

## 6. 本地 Agent 辅助规划

Agent 能力解决“结合需求和实际代码库，把交付目标拆成可执行任务，并给出可解释的工时估算”这一
问题。第一版只提供 Skill + CLI 接入；Codex、Claude 或其他 Agent 宿主在客户本地拥有对话和代码库
工具，Wayline 不调用模型，也不接收代码库、完整对话、思考过程或中间 Analysis。

输入：

- 用户填写的需求文本；
- 用户在本地提供的需求文档；
- 客户本地代码库及 Agent 通过代码工具提取的相关证据（如果存在）；
- CLI 经 Gateway 白名单读取的 Organization、Delivery Request、Current Version 与协议上下文
  （`GET .../context`）；
- 可参与交付的 Developer Profile 及其技术能力。

输出：

- 一张候选任务图；
- 每个普通 Task Node 的复杂度和预计工时；
- 估算依据、假设和不确定项；
- 与估算有关的代码位置或摘要，但不上传无关源码；
- 可选的负责人建议。

用户可见结果分为两层：Agent 的解释、追问和中间推理留在本地 Agent 对话中；Wayline 只保存最终
候选 Version、结构化估算和必要的提交元数据。业务 CLI 必须能够稳定读取和展示 Candidate、Version
Diff 与冲突信息，未来 Hub 页面再提供可视化审核；不能为了“查看分析”重新引入服务端 Conversation
或 Analysis 存储。

建议流程：

1. Hub User 创建 Delivery Request，并按 Agent 或开发者反馈直接更新标题与需求描述；
2. 用户在本地 Agent 对话中发起一个或多个分析任务；分析非阻塞，用户可以继续对话或并发处理其他需求；
3. Agent 通过 CLI 读取有权限的 Organization 和 Delivery Request 上下文，并在本地按需分析代码库；
4. 信息不足时 Agent 在本地向用户追问；Wayline 不保存这段对话或失败的中间分析；
5. Agent 按 Task Graph 协议一次性提交新 Version，并携带读取时的
   `expected_current_version_id`；过期结果返回 409，不能覆盖较新的工作区；
6. 用户指示 Agent 将指定 Version 发起为候选审批；Version 提交本身不自动创建或批准 Change；
7. Agent 可以代表当前 Hub User 批准、要求修改或撤回本人发起的审批；Admin 仍需独立批准
   同一个 Candidate；
8. 双方批准后任务图自动发布为正式交付计划，状态进入 `developing`；
9. Admin User 根据交付结果手动将 Delivery Request 标记为 `completed`；普通节点是否全部完成不构成前置条件。

Agent 生成的 Task Graph 只能先提交为新 Version，再由独立 Change 审批；不能直接发布，也不形成
不可撤销的服务承诺。Agent 不是
Organization Member 或第三种身份；所有 API 调用代表批准 CLI Session 的 Hub User，Hub 每次请求
重新校验 Membership，写入同时记录用户和 `agent_cli` 渠道。

## 7. 工时与订阅

> 第一版服务工时（组织服务点数、按任务人工扣除、工作日/周末倍率）的已确认规则见
> [服务工时产品需求文档](./prd-service-hour.md)。本节其余内容为早期讨论。

商业沟通中已有“一周 30 小时、按月付费”的服务示例，但尚未确认它是唯一套餐还是示例。

要实现客户关心的“服务时长”，产品至少需要区分：

- 预计工时：计划阶段的估算；
- 实际工时：交付过程中真实消耗；
- 可用工时：订阅周期内可使用的额度；
- 已用/预留工时：用于判断本周期剩余额度。

> 待拍板：订阅、额度和实际工时是否属于第一版所说的“核心数据库模型”。如果属于，需要先明确周期边界、未用额度是否结转、超额如何处理、暂停订阅如何处理，以及工时由谁提交和确认。

建议将“展示预计工时和任务进度”作为第一阶段，将“计费、额度扣减和支付”作为后续阶段；但如果工作台上线即需要向客户展示剩余服务时长，则实际工时记录必须进入 MVP。

## 8. MCP 进度同步

后续可提供 MCP Server，使交付团队能从 Codex 等开发工具中：

- 查询本人负责的任务；
- 更新任务状态和进度；
- 追加交付说明或工作记录。

MCP 使用与 Web 端相同的身份、组织权限和审计规则，不绕过应用服务直接写数据库。

MCP 不属于第一版。若后续实现，默认复用当前 Hub User 委托、Organization Membership、CLI 白名单
和审计边界，不引入组织级 Service Account；如确需无人值守身份，应另行完成威胁建模和产品决策。

## 9. 目标用户流程（不作为第一版 MVP 验收标准）

### 9.1 客户开始使用

1. Hub User 注册或登录；
2. 创建 Organization，并成为 Owner；
3. 系统创建默认任务分组；
4. Hub User 创建 Delivery Request，并可按 Agent 或开发者反馈持续更新标题与需求描述；
5. Agent 分析需求，开发者确认任务图、预计工时并发布交付计划；
6. 客户持续只读查看任务进度和执行评论。

交付过程中，客户可以通过更新需求描述或线下渠道与开发者沟通调整要求。客户不能直接修改正式任务图或
写入执行评论，由 Admin User 根据沟通结果实施变更。

### 9.2 交付团队推进任务

1. 有权操作交付任务的内部用户登录；
2. 查看待分配或已分配的 Task Node；
3. 为任务选择一个独立的 Developer Profile 作为负责人；
4. 更新状态、进度和工作记录；
5. 完成所有前置节点后推进后续节点；
6. Admin User 根据实际交付结果手动将 Delivery Request 标记为完成；普通节点状态仅表达任务进度，不自动决定 Delivery Request 状态。

> 待拍板：哪些登录身份可以分配负责人、更新状态和记录工时；Developer Profile 本身不产生这些权限。

## 10. 交付阶段

### 10.1 第一版 MVP：后端基础能力

- 保持 Gateway、User、Hub Worker 的部署和路由边界可运行；AI Worker 只保留源码与构建兼容，产品流程不依赖；
- 保持 Hub User 注册/登录、Admin User 登录和 JWT/JWKS 能力可用；
- 为核心 Hub 领域提供版本化数据库 migration、领域模型、Repository、应用服务和基础 API；
- Admin User 可以通过写 API 创建和修改由后台治理的核心 Hub 资源；
- Hub User 可以创建并维护所在 Organization 的 Delivery Request，通过编辑租约保存工作区 Version，
  并只读查看正式任务图；
- 对 Organization 资源实施身份校验和组织隔离；
- 对任务图实施唯一 Summary Node、禁止环和引用完整性等领域约束；
- 对外提供 OpenAPI 契约、稳定错误码和请求 ID；
- 使用自动化测试覆盖核心模型、权限和 API 行为；
- 除 CLI Device Flow 的最小激活页外，不开发官网、完整 Hub 或管理后台页面，也不要求完整客户交付流程上线。

> 待拍板：“核心数据库模型”和对应基础 API 的准确清单。

### 10.2 Agent CLI 接入

- User Worker Device Authorization、可撤销 CLI Session 和轮换式 opaque Refresh Token；
- Gateway 校验 CLI JWT、清除伪造可信 Header，并限制 CLI 与普通 Web Token 的路由能力；
- `skill-wayline` 的 `wayline-cli` 提供 Hub User Device Flow 与业务命令；独立的 `wayline-cli-admin`
  尚未实现；
- CLI 经 Gateway 白名单复用 Hub User API，对 Organization 和执行态只读，并提供当前 Hub User 有权
  执行的 Task Group、Delivery
  Request、Version 和 User 一侧审批能力；不提供 Organization 写入、Lease、Task Execution/评论写入、
  成员管理、Admin 确认或直接发布；
- User Web 提供 `/cli/activate` 设备授权激活页；
- Skill 只调用 CLI，不直接处理 Token 或自定义 Task Graph 协议。

### 10.3 后续阶段：客户协作流程

- 完整的 Organization Membership 与成员治理；
- 客户创建、追加和回溯 Delivery Request；
- Admin User 发布和调整任务图；
- 客户只读查看任务图、执行态和评论；
- 需求附件和客户可见的进度展示；
- 实际工时记录和服务额度展示。

### 10.4 本地 Agent 辅助规划

- 本地需求文档和代码库分析；
- 非阻塞、可并发的任务拆解和工时估算；
- 候选任务图审核、修改和发布；
- 基于 Developer Profile 的负责人建议。

服务端 AI Worker 已废弃，源码暂时保留但当前产品不使用。Agent 分析由客户本地的 Skill + CLI
完成，Hub 只提供面向 Agent 的受限 API，并保存最终业务产物。

### 10.5 后续阶段：交付自动化与商业闭环

- MCP 进度同步；
- 实际工时记录与确认；
- 订阅周期、额度、超额和结转；
- 通知，以及成员移除、Owner 转让等更完整的成员治理；
- 支付或外部计费系统集成。

## 11. 非功能要求

- Gateway 是唯一公网后端入口，下游服务不直接暴露；
- 所有组织资源访问必须校验调用者的 Organization Membership，不信任客户端传入的身份头；
- CLI 操作 Delivery Request 及子资源时必须确认资源属于用户选定的 Organization（当前由 CLI 携带
  `organization_id` 前置条件，后续改为 CLI 本地比对），不提供跨组织列表；服务端按 UUID 定位资源并
  校验 Membership，不按客户端类型追加参数要求；
- 用户、组织和任务等服务之间不共享数据库表，不建立跨服务外键；
- 任务图变更必须在单次业务事务内完成 DAG 校验与持久化；数据库不通过递归函数或触发器承担 DAG 业务校验；
- Delivery Request 的 Version 快照、Current 指针移动与审计必须在同一事务中提交，既有 Version 不可被覆盖；
- 本地 Agent 分析不能阻塞用户继续对话或启动其他分析任务；Wayline 只接收最终业务产物；
- Agent 提交必须使用 `expected_current_version_id` 做 compare-and-swap，不能覆盖较新版本；离线提交
  不要求 `Idempotency-Key`，也不建立额外幂等表；
- CLI 的帮助、版本和认证生命周期命令面向人类输出文本；Organization、Delivery Request、Version、
  Diff、Change 等 Agent 业务/API 工具命令固定输出版本化 JSON，不提供格式切换；
- Wayline 不要求客户上传代码库；如未来增加服务端代码处理，必须先明确隔离、加密、保留期限、
  删除证明、供应商访问和客户授权，不能沿用本地 Agent 的默认信任假设；
- 关键治理操作、任务图发布和工时调整需要可追溯；
- 所有客户可见时间应明确时区，数据库统一存储带时区时间；
- API 需要稳定的错误码、请求 ID 和 OpenAPI 文档。

## 12. 当前实现基线

截至 2026-10-25，代码仓库已经具备：

- Gateway Worker：唯一入口、JWT 校验、可信身份头、CLI claim 验证，以及普通 Web/CLI 路由隔离与
  `/oss` 转发；
- User Worker：Hub User 注册/登录/个人信息、Google 与 GitHub OAuth、Admin User 登录、JWT/JWKS、
  CLI Device Authorization、可撤销 CLI Session 和 Refresh Token 原子轮换；
- Hub Worker：Organization、Membership、邮箱邀请与审计、Developer Profile，以及完整的任务系统
  Module：Delivery Request（Version/Edit Lease/Change）、Task Graph、Task Execution、Task Discussion；
- OSS Worker：Supabase Storage 反腐层，签名 URL 直传与读取，经 Gateway 以 `/oss` 暴露；
- AI Worker：已废弃；源码和可运行边界暂时保留，当前产品不使用；
- `skill-wayline` 外部仓库：Node CLI 与四个 Skill，覆盖登录、Organization 只读、Task Group、
  Delivery Request、Version 提交与 Diff、Change 审批、执行态与评论只读；
- User 与 Hub 各自拥有数据库 Schema，不使用跨服务外键。

组织邀请邮件通过 Resend 投递，已在 Hub 的 bootstrap 与 Docker 两侧接线；配置不完整时邀请仍创建，
`delivery_status` 停留在 `queued`。Admin CLI 的离线 Version 提交入口、Admin Web 的 CLI Session 列表
和工时、订阅、MCP 尚未实现。

任务系统 migration 覆盖任务分组、Delivery Request 与不可变 Version、Edit Lease、Change、稳定
Node Identity、执行态（含 UUID 数组负责人）和 Task Node 评论。评论是 User/Agent 只读、Admin 代表
Developer Profile 写入；实际 Admin 操作者进入审计。

## 13. 第一版 MVP 验收标准

第一版 MVP 至少应满足：

- 核心数据库 migration 可以在空数据库上完整执行并回滚；
- 数据库约束、领域模型与 API 契约保持一致；
- 核心资源可以通过 API 创建、读取和按已确认规则修改；
- Admin User 与 Hub User 的身份边界能够被正确执行；
- CLI Access JWT 只能访问服务在接口上声明对 CLI 开放的 Hub User API 和当前 CLI Session API（默认拒绝），
  普通 Web Access JWT 不受该白名单约束，也不携带 CLI claim；
- Refresh Token 只以 HMAC 形式保存于服务端、每次刷新原子轮换，旧 Token 重放会撤销 Session；
- Hub User 可以创建自己所在 Organization 的 Delivery Request 并更新其标题与描述；Admin User 不能代替客户创建 Delivery Request；
- 未授权调用方无法访问或修改不属于自己的 Organization 数据；
- Hub User 无法通过 API 直接修改正式任务图；
- 非法 DAG 变更必须被业务层拒绝，合法变更保持事务一致性；
- OpenAPI、类型检查、Lint、测试和构建全部通过。

第一版不以页面完成度、客户活跃度、进度更新频率、Agent 估算准确率或支付
闭环作为验收标准。CLI 链路还必须验证显式 Organization 隔离、Membership、`expected_current_version_id`
冲突、User 审批命令、双确认发布，以及 Lease、Task Execution 写入和伪造 Admin 确认不可达。

## 14. 待拍板事项索引

按对数据模型和实施顺序的影响排序：

1. 第一版核心模型和对应基础 API 的准确清单；
2. Task Node 状态机，以及是否删除重复的“是否完成”；
3. Delivery Request 完成后的重开规则，以及分析失败的重试上限和错误展示；
4. 组织完整权限矩阵、成员移除规则和 Owner 生命周期（成员加入已由邮箱邀请确定）；
5. Task Node 删除与任务图变更历史策略；
6. 负责人是单人还是多人，以及是否允许为空（执行态已按最多 20 人的 UUID 数组落地，允许为空）；
7. Admin 评论编辑删除、@成员和附件规则；
8. MCP、支付分别属于哪个发布阶段（Google 与 GitHub OAuth 已交付）；
9. ~~`pending_analysis`、`agent_analyzing`、`analysis_failed` 在本地 Agent 模式下是保留人工状态、改名还是移除~~
   已定：三个分析态移除，状态收敛为 `planning`、`developing`、`completed`；
10. 客户是否需要可选的代码证据脱敏/过滤规则，以及未来是否允许任何服务端代码库接入。
