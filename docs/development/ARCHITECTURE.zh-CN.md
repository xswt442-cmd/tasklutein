# 架构

[English](ARCHITECTURE.en.md) · 简体中文

## 组件与归属

Cloudflare Worker 提供 React 静态资源和公网入口。部署时为 Web 主机和 MCP 主机配置两个 hostname：Web 主机提供静态页面并代理 `/api/*`，MCP 主机只代理 `/mcp`。Worker 不连接 PostgreSQL，不执行业务规则，也不托管 MCP Server。

腾讯云环境通过 Docker Compose 运行 `api`（FastAPI/SQLAlchemy）、`db`（PostgreSQL）、`mcp`（Node.js/MCP SDK Streamable HTTP）、`router`（Caddy）和可选的 `tunnel`（cloudflared）。浏览器和 Agent 的请求都经 Worker 到达源站，MCP Server 再通过 REST 调用 FastAPI。

```mermaid
flowchart LR
    Browser[Browser] --> WebHost[Worker Web host]
    WebHost --> Assets[React Assets]
    WebHost -->|/api/*| Tunnel[Cloudflare Tunnel]
    Agent[Remote Agent] --> McpHost[Worker MCP host]
    McpHost -->|/mcp| Tunnel
    Tunnel --> Caddy
    Caddy --> API[FastAPI]
    Caddy --> MCP[MCP HTTP]
    MCP -->|REST| API
    API --> DB[(PostgreSQL)]
    Local[Local Agent] --> Stdio[MCP stdio]
    Stdio -->|REST| API
```

## 网络与身份边界

Web 与 MCP 使用不同的 Worker hostname。Web hostname 将 `/api` 和 `/api/*` 转发到 API，其他路径交给静态 Assets，并拒绝 `/mcp` 路径。MCP hostname 只接受精确的 `/mcp`，其他路径返回 `404`。Worker 从可信的运行环境读取源站 URL 和网关密钥。它用自己生成的值覆盖客户端提供的 `X-Tasklutein-Gateway`，删除客户端伪造的内部身份 Header，并拒绝源站的 3xx 重定向。

Web 静态前端可公开访问。游客只看到不可操作的界面预览，页面不会请求工作区数据。`/api/*` 由 Cloudflare Access 保护，网页用户通过 One-time PIN 验证。Worker 使用配置的 Access issuer、audience 和公开 JWKS 验证 `Cf-Access-Jwt-Assertion` 的 RS256 签名及 `iss`、`aud`、`exp`、`sub` 声明，并要求有效的 `email`。Worker 将验证后的 issuer、subject 和 email 作为内部 Header 发送给 FastAPI。FastAPI 只在源站网关密钥通过验证后接受这些 Header，客户端直接提交的同名 Header 会先被 Worker 删除，再写入验证后的值。浏览器不使用业务 Bearer Token。浏览器登录后调用 `POST /api/session/bootstrap`，由它建立或读取用户及其个人工作区。`GET /api/session/login` 是受 Access 保护的登录入口，验证完成后把浏览器送回首页。更具体的 `/api/health` Access 应用允许无需用户身份的健康检查。

Web Access 应用的会话时长配置为 30 天，对应的 Allow Policy 继承应用时长。此配置不改变 Cloudflare Access 的全局会话时长。浏览器保留有效 Cookie 时，重新打开页面会复用会话。会话到期、主动退出或删除 Cookie 后，需要重新认证。

FastAPI 以 Access issuer 与 subject 识别用户，并为首次访问的用户建立一个个人工作区。用户也可以创建团队工作区，Owner 可以重命名团队、邀请已注册账户并撤回未处理的邀请，非 Owner 成员可随时退出团队。删除任务、恢复或清除归档以及删除活动记录仅限工作区 Owner；团队内 Agent 密钥仅对创建者本人与 Owner 可见可编辑可删；评论仅作者本人与 Owner 可删除。成员退出或被移除时，同一事务会清空其在未归档任务上的负责人并递增版本、保留已归档任务快照不动，并物理删除其团队 Agent 密钥。

归档记录与全部汇报、评论、评审保留只读：对已归档任务写评论或评审返回 `409 task_archived`，活跃任务的 `PATCH` 与 `POST /api/tasks/{id}/reports` 对已归档任务返回 `404 task_not_found`。`POST /api/history/tasks/{uuid}/restore` 可由 Owner 恢复归档任务；`DELETE /api/history/tasks/{uuid}` 仅限已归档任务，对活跃任务调用返回 `409 task_not_archived`。自 `0007_team_review_concurrency` 以来未新增数据库迁移。

用户可以在当前工作区创建多个 Agent 密钥、编辑名称和到期时间，或者永久删除。每个密钥固定绑定一个工作区，每次认证都会检查创建者是否仍是该工作区成员。明文只在创建响应中返回一次，数据库保存 SHA-256 摘要以及用于显示的短前缀。密钥列表只返回 `tlu_` 前缀及其后的 3 个字符。删除密钥会物理移除密钥行及其摘要，历史汇报、评论和活动保留，但 `agent_token_id` 被置空。远程 MCP 主机要求 `Authorization: Bearer <Agent key>`，并通过 `/api/agent/whoami` 验证密钥。成员被移除后，该成员创建的团队密钥立即失效，其个人工作区密钥不受影响。MCP 不使用 Cloudflare Access 浏览器会话。

Worker 和源站分别验证 `ORIGIN_GATEWAY_TOKEN` / `EDGE_GATEWAY_TOKEN`（值相同）。FastAPI 和 MCP HTTP 在处理业务请求前验证网关密钥。数据库、FastAPI 和 Caddy 的宿主机端口只绑定 `127.0.0.1`，MCP HTTP 端口不发布到宿主机。即使能直接访问 Cloudflare Tunnel 的 hostname，缺少网关密钥也无法访问 API 或 MCP 业务接口。

## 数据库、隔离与旧数据迁移

PostgreSQL 是生产数据源。`apps/api/migrations/0001_init.sql` 为新卷初始化旧版基础表，`apps/api/alembic/` 管理版本化迁移。`0002_identity_workspace` 创建用户、个人工作区和 Agent 密钥表，并为旧任务增加可空的工作区关联，为汇报增加可空的身份归属。`0003_task_workspace_required` 将任务的工作区关联设为必填。`0004_task_history` 为任务增加可空的 UTC `archived_at`，并创建按工作区存储活动的表。`0005_report_comments` 为汇报增加评论表，并通过汇报外键级联删除评论。`0006_agent_token_hard_delete` 允许物理删除 Agent 密钥，并在汇报和评论中清空该密钥的外键。`0007_team_review_concurrency` 增加团队工作区成员和邀请、任务负责人和版本，以及汇报评审表。

API 启动时不会自动执行迁移。

升级旧数据库时，先把数据库迁移到 `0002_identity_workspace`，再让目标用户通过 Cloudflare Access 登录，建立用户记录和个人工作区。若仍有未归属任务，维护者随后在执行 `0003_task_workspace_required` 时显式设置 `TASKLUTEIN_LEGACY_OWNER_ISSUER`、`TASKLUTEIN_LEGACY_OWNER_SUBJECT`、`TASKLUTEIN_LEGACY_OWNER_EMAIL`，并将 `TASKLUTEIN_LEGACY_TASKS_CONFIRM` 设置为 `assign-existing-tasks`。目标用户必须同时满足三个条件：匹配这三个身份值、未被禁用、已有工作区。任一条件不满足，迁移就会失败。

迁移把所有未归属任务指派给这一个工作区，然后把任务的工作区字段设为非空。迁移不会猜测或拆分原来的共享数据。已有任务、汇报内容及其来源都会保留。旧汇报没有可恢复的用户或密钥归属，其 `actor_user_id` 和 `agent_token_id` 继续为空。

随后依次应用 `0004_task_history`、`0005_report_comments`、`0006_agent_token_hard_delete` 和 `0007_team_review_concurrency`。`0007` 将所有既有工作区标记为个人工作区并回填 Owner 成员，不移动任务、汇报、评论、活动或密钥，也不更改已有 ID。现有任务的版本初始化为 `1`。如果不存在未归属任务，就不需要提供旧数据归属配置。

任务保存标题、说明、状态、负责人、工作区 ID、单调递增的版本和时间戳；活跃任务的负责人必须是当前工作区的成员（归档任务保留快照中的原 `assignee_user_id`，恢复时若该成员已离队则自动清空）。每条汇报通过级联外键关联任务，每个评审按汇报和评审用户唯一保存。

`archived_at` 为空的任务才会出现在当前列表、搜索结果、Overview 和活跃任务 MCP 工具（`list_tasks`、`get_task`、`update_task`、`add_report`）中，这些查询都排除归档任务，归档快照则由 `list_archived_tasks` 和 `get_archived_task` 读取。归档后原任务行不再变更，任务 ID 和全部字段保留，所有关联汇报、评论和评审也保留。归档记录、汇报、评论和评审可以通过读取接口查看，归档后不能写评论或评审。

通过 `DELETE /api/history/tasks/{uuid}` 清理已归档任务会物理删除该任务、汇报、评论、评审和活动。

每次任务或汇报实际发生变更时，FastAPI 在同一个数据库事务中写入活动。事件类型包括 `task.created`、`task.updated`、`task.status_changed`、`task.deleted` 和 `report.created`。没有变化的任务 PATCH 不更新 `updated_at`，也不产生事件。一次同时修改状态和其他字段的 PATCH 只写一条 `task.status_changed`。活动摘要只记录受控的变更字段和状态前后值，不复制任务说明、汇报正文或密钥。活动属于可删除的业务历史记录，不提供不可篡改的安全审计保证。

任务 PATCH 必须携带读取时的 `expected_version`。FastAPI 锁定任务后比较版本。缺少版本时返回 `428`，版本过期时返回 `409 task_version_conflict`，并在响应中附带最新任务。实际修改时，字段变更、版本递增和活动写入在同一个 PostgreSQL 事务中提交；没有变化时不递增版本，也不更新修改时间。MCP 的 `update_task` 同样要求版本。Agent 收到冲突后必须重新读取并自行比较，API 不会自动重试。移除成员时，同一个事务会清除该成员的任务负责人，并递增受影响任务的版本。

任务更新、追加汇报、归档和清理整组历史都会锁定目标任务并检查归档状态，确保归档后不再写入汇报。任务数据与活动共用事务，活动写入失败时会回滚对应的业务变更。活动与历史查询由 FastAPI 按当前 `workspace_id` 和已验证身份限定。

汇报、评论、评审和活动保留已验证用户的 ID；Agent 密钥存续时也保留其 ID，永久删除密钥时会清空对应的 `agent_token_id`，历史仍保留来源和用户归属。读取时 `actor_name` 从仍关联的用户邮箱或密钥名称解析，因此邮箱同步或密钥改名会改变旧记录的显示名称。删除密钥后，记录不再显示该密钥名称。系统不保存操作发生时的名称快照，旧汇报中无法恢复的身份保持未知，界面只显示来源。MCP 只调用 REST，网页和 Agent 因此共用同一套业务规则。

评论附属于单条汇报，是平面记录，不构成回复线程。Web 用户和 Agent 密钥都可以在各自的工作区读取和添加评论，只有 Web 用户能物理删除评论。评论的增删不写活动，也不更新任务的 `updated_at`。MCP 通过 FastAPI REST 提供 `list_report_comments` 和 `add_report_comment`。

评审是独立于评论的记录。人类成员对汇报提交 1–5 分、`approved` 或 `needs_work` 判定和可选评语，同一成员重复提交时会更新自己已有的那条评审。Agent 只能读取评审。`/api/inbox` 分页列出当前用户负责的未归档任务，以及每个任务中其他操作者最新且尚未评审的汇报，不会发送通知或实时推送。

首次真实归档后，忽略 `archived_at` 的旧后端可能把归档任务重新显示在当前列表中。回退版本必须保留归档过滤和工作区隔离。移除历史 schema 需要单独审查，不能靠删除历史记录回退。

## MCP 传输与限制

`apps/mcp/src/server.ts` 与 `tool-names.json` 定义并校验 15 个工具，包括任务、汇报、评论与评审读写，以及工作区信息、成员、概览、活动与归档只读查询。`index.ts` 提供本地 stdio 适配器，`http.ts` 提供带 `/health` 检查的远程 Streamable HTTP Server。远程 MCP 使用无状态 HTTP 模式，每个 POST 使用独立的传输并返回 JSON，请求体上限为 1 MiB。客户端必须支持自定义 `Authorization` 请求头。

Worker 将 HTTP 请求和响应流转发到源站。远程 MCP host 与 Web host 分开部署，Web host 上的 `/mcp` 不会转发给 MCP Server。MCP 的 GET/SSE 等能力取决于 Server 的传输实现，当前的无状态服务不提供可恢复的长期 SSE 会话。

## 代码边界

- `apps/web/`：React 界面、分模块的 `api/`/`hooks/`/`lib/`/`components/`/`pages/`、4 套 CSS 变量配色主题及 Vite/Tailwind 构建。
- `apps/edge/`：Cloudflare Worker、Access JWT 验证、Host/配置校验、路径规范化与静态 Assets 绑定。
- `apps/api/`：FastAPI 应用（拆分为 `errors.py`、`middleware.py`、`provisioning.py`、`queries.py` 与按领域划分的 `routers/`）、PostgreSQL 模型、Alembic 迁移与按领域拆分的测试套件。
- `apps/mcp/`：调用 FastAPI REST API 的 Node MCP stdio/HTTP 适配器、`tool-names.json` 及 15 个工具实现。
- `apps/api/migrations/0001_init.sql`：新建 PostgreSQL 数据卷时使用的基础 SQL 初始化脚本。
- `deploy/`：Docker Compose、Caddy 和 Tunnel 配置。
- `scripts/` 与 `tests/`：仓库级维护工具与跨服务集成测试。

API 与 MCP 是经 Worker 访问的独立服务。任务业务规则和数据库访问集中在 FastAPI。
