# HTTP API 与 MCP 工具

[English](API.en.md) · 简体中文

## 公网入口与认证

Web 和远程 MCP 使用各自配置的 Cloudflare Worker hostname。Web 主机提供静态页面和 `/api/*`，MCP 主机只提供精确路径 `/mcp`，该主机上的其他路径返回 `404`。Web 主机上的 `/mcp` 不会转发到 MCP Server。请使用部署配置中的 `<web-host>` 和 `<mcp-host>`，不要把两种入口混成一个 URL。

网页前端可由游客浏览，游客看到的界面不请求工作区数据，也不提供业务操作。Web API 路径 `/api/*` 由 Cloudflare Access 保护。Worker 验证 Access JWT 后，将签发方、subject 和已验证邮箱作为内部身份 Header 转发给 FastAPI，并移除客户端伪造的同名 Header。除 `GET /api/health` 外，Web API 要求已建立的用户身份。浏览器登录后调用 `POST /api/session/bootstrap`，由它建立或读取用户和默认个人工作区。`GET /api/session/login` 是 Worker 提供的 Access 登录入口，验证后重定向到首页。浏览器不发送业务 Bearer Token。

Web Cloudflare Access 应用的会话时长为 30 天，Allow Policy 继承应用时长，全局 Access 会话时长不变。浏览器保留有效 Cookie 时，重新打开网站会复用会话。会话到期、主动退出或删除 Cookie 后，需要重新认证。

远程 MCP 客户端将 Agent 密钥作为 `Authorization: Bearer <AGENT_KEY>` 发送到 `https://<mcp-host>/mcp`。每个密钥固定绑定创建时选定的个人或团队工作区。MCP Server 用该密钥调用 FastAPI，服务端在每次请求时检查密钥创建者仍是该工作区成员。客户端不得提供 `X-Tasklutein-Gateway` 或内部身份 Header。Worker 注入 `ORIGIN_GATEWAY_TOKEN` 对应的网关 Header，FastAPI 与 MCP HTTP 通过 `EDGE_GATEWAY_TOKEN` 校验。

`GET /api/health` 不要求用户身份，`GET /api/ready` 要求已建立的 Web 身份或有效的 Agent 密钥。除健康检查外，所有业务接口只读取或修改调用者当前工作区的数据。网页请求可以通过 `X-Tasklutein-Workspace-ID` 选择已加入的工作区，FastAPI 每次都会根据成员关系授权，不能靠 Header 获得额外权限。没有该 Header 时使用个人工作区。Agent 密钥固定在其所属工作区，不能通过 Header 切换。其他工作区中的任务按 `404` 处理。

## 会话与工作区 Agent 密钥

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/session/bootstrap` | 根据 Worker 验证的 Access 身份建立或返回用户及个人工作区 |
| GET | `/api/me` | 返回当前用户及工作区；需要已建立的 Web 身份 |
| GET | `/api/agent-tokens` | 列出当前工作区的 Agent 密钥元数据 |
| POST | `/api/agent-tokens` | 为当前工作区创建 Agent 密钥 |
| PATCH | `/api/agent-tokens/{uuid}` | 修改未撤销密钥的名称或到期时间 |
| DELETE | `/api/agent-tokens/{uuid}` | 永久删除当前工作区的密钥 |
| GET | `/api/agent/whoami` | 校验 Agent 密钥并返回其用户、工作区和密钥标识 |

`POST /api/agent-tokens` 接受 `{"name":"Build agent","expires_at":null}`。`name` 长度为 1–80 个字符。可选的 `expires_at` 必须带时区，并且是未来的时间。成功返回 `201`，包含一次性明文 `secret` 和不含明文的 `token` 元数据。服务端只保存密钥摘要和显示前缀，明文只在创建响应中出现，之后不能通过 API 再次读取。

元数据中的 `prefix` 由 `tlu_` 和紧随其后的 3 个密钥字符组成。列表和更新响应不包含其余密钥字符、明文或摘要。列表包含 `id`、`name`、`prefix`、创建时间、到期时间和撤销时间。升级前已撤销的密钥仍会列出，直到用户删除。列表包含 `id`、`name`、`prefix`、创建时间、到期时间和撤销时间。升级前已撤销的密钥仍会列出，直到用户删除。

`PATCH` 可以分别更新 `name` 和 `expires_at`，将 `expires_at` 设为 `null` 表示永不过期。只有当前工作区的未撤销密钥可以更新。已撤销的密钥返回 `409`，其他工作区的密钥返回 `404`。

`DELETE` 永久删除密钥行并返回 `204`，重复删除返回 `404`。关联的汇报、评论和活动保留，`agent_token_id` 置空，因此历史记录不再显示该密钥名称。

Agent 密钥只允许在 MCP 身份验证和 MCP 所调用的 API 中使用。通过 Web hostname 发起的 `/api/*` 请求按 Web 身份认证，该 hostname 不提供使用 Agent Bearer 密钥的公共 REST 登录方式。

## 工作区、邀请与成员

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/workspaces` | 列出当前用户所属工作区及角色 |
| POST | `/api/workspaces` | 创建团队工作区；创建者为 Owner |
| GET | `/api/workspaces/{workspace_id}/members` | 查看团队成员 |
| GET | `/api/workspaces/{workspace_id}/invitations` | Owner 查看团队邀请 |
| POST | `/api/workspaces/{workspace_id}/invitations` | Owner 邀请已注册用户 |
| GET | `/api/invitations` | 列出发给当前用户的邀请 |
| POST | `/api/invitations/{invitation_id}/accept` | 接受邀请并加入团队 |
| POST | `/api/invitations/{invitation_id}/decline` | 拒绝邀请 |
| DELETE | `/api/workspaces/{workspace_id}/members/{user_id}` | Owner 移除成员 |

邀请请求体为 `{"email":"member@example.com"}`。邀请目标必须是已有 Tasklutein 账户，服务端不会发送邮件，也不会创建账户。团队角色为 `owner` 和 `member`：Owner 可以邀请或移除成员，团队成员可以访问该工作区的任务、汇报、评论和评审。当前不支持角色变更、Owner 退出或删除团队。被移除的成员立即失去团队访问权，其团队 Agent 密钥也因创建者不再是成员而立即失效。如果该成员是任务负责人，移除操作会在同一个事务中清空负责人、递增相应任务的版本并记录活动。

网页请求通过 `X-Tasklutein-Workspace-ID` 选择工作区，FastAPI 每次按成员关系授权，不能靠 Header 获得额外权限，没有该 Header 时使用个人工作区。Agent 密钥固定绑定创建时选定的工作区，不能通过该 Header 切换。Worker 只透传这个选择 Header，并移除伪造的内部身份 Header。

## 任务 REST API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查，无需用户身份 |
| GET | `/api/ready` | 数据库就绪检查；需有效用户或 Agent 身份 |
| GET | `/api/overview` | 当前工作区的任务总数、状态分布和最近活动 |
| GET | `/api/tasks` | 筛选并分页查询当前工作区任务 |
| POST | `/api/tasks` | 在当前工作区创建任务 |
| GET | `/api/tasks/{uuid}` | 查询当前工作区中的任务 |
| PATCH | `/api/tasks/{uuid}` | 按读取时的版本修改标题、说明、状态或负责人 |
| GET | `/api/inbox` | 分页查看分配给当前用户的任务和待评审汇报 |
| DELETE | `/api/tasks/{uuid}?history=keep` | 归档任务并保留任务快照、汇报和活动 |
| DELETE | `/api/tasks/{uuid}?history=delete` | 物理删除任务、汇报和活动 |

创建数据：

```json
{"title":"Fix release workflow","description":"Run CI and verify results","status":"todo"}
```

状态合法值：`todo`、`in_progress`、`done`。成功创建返回 `201` 和 `{"task":...}`。列表返回 `{"tasks":[],"total":0,"limit":25,"offset":0}`，详情与更新返回 `{"task":...}`，删除成功返回 `204`。不合法字段返回 `422`，当前工作区中不存在的任务返回 `404`。`done` 是任务状态，不表示归档。

任务创建时的 `version` 为 `1`，详情、列表、创建与更新响应都返回当前版本。`PATCH` 必须在 JSON 请求体中提供读取时的 `expected_version`，例如 `{"title":"Fix release workflow","expected_version":1}`。缺少该字段返回 `428 expected_version_required`；版本已变化时返回 `409 task_version_conflict`，并在响应的 `latest_task` 中提供服务器当前的任务。调用者应保留自己的输入，重新读取该任务并比较后再决定是否提交，服务器不会自动覆盖或重试。没有实际字段变化时，版本、更新时间和活动都不变。成功修改时，字段变化、版本递增和活动在同一个事务中提交。

可选负责人字段为 `assignee_user_id`，值必须是当前工作区成员 ID，传 `null` 表示清除负责人。列表参数 `assignee` 可为 `me`、`unassigned` 或当前工作区成员 UUID。负责人被清空时版本会递增，以便正在编辑同一任务的客户端发现冲突。

`GET /api/inbox` 接受 `limit`（1–100，默认 20）和非负 `offset`，按更新时间分页返回 `tasks` 与 `reports`。任务列表包含分配给当前用户的未归档任务。汇报列表包含当前工作区内其他操作者在每个任务提交的最新汇报，并排除当前用户已评审的记录。该接口只做查询，不发送通知。

当前任务接口、Overview、搜索和 MCP 任务工具只返回 `archived_at` 为空的任务。归档任务只能通过历史接口读取。通过当前任务接口或汇报接口访问归档任务，或者访问其他工作区的任务，都会返回 `404`。

列表接口接受 `status`、`q`（标题和说明中的不区分大小写字面文本搜索，最多 200 字符）、`sort`（`updated_desc` 或 `created_desc`）、`limit`（1–200）与非负 `offset`。省略 `limit` 时最多返回 200 条，时间相同的记录按 UUID 降序排序。`total` 表示匹配当前筛选条件的全部工作区任务数，与当前页无关。

`GET /api/overview` 返回 `total`、`by_status`、`recent_activities` 和 `generated_at`。状态计数覆盖当前工作区所有当前任务，而不是最近 200 条。最近活动最多五条，并排除其他工作区的记录。

## 汇报 REST API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/tasks/{uuid}/reports` | 分页查询当前工作区任务的汇报 |
| POST | `/api/tasks/{uuid}/reports` | 追加汇报并返回 `201` |

每条汇报可以有独立的平面评论，不支持回复线程。评论接口按汇报及其所属任务的工作区隔离，当前工作区的 Web 用户和 Agent 密钥都可以读取和添加评论。请求体为 `{"content":"..."}`，内容去除首尾空白后必须为 1–2000 个字符。列表支持 `limit`（1–100，默认 25）和非负 `offset`，按创建时间及 UUID 升序稳定排序，返回 `comments`、`total`、`limit` 和 `offset`。评论响应包含 `id`、`report_id`、`content`、`source`、当前的 `actor_name` 及 UTC `created_at`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/reports/{report_id}/comments` | 分页读取当前工作区汇报的评论；归档汇报仍可读取 |
| POST | `/api/reports/{report_id}/comments` | 添加评论并返回 `201`；归档汇报不可写 |
| DELETE | `/api/reports/{report_id}/comments/{comment_id}` | 物理删除评论；仅 Web 用户可操作，归档汇报不可写 |

评论删除后不能恢复。物理删除汇报、任务或整组历史时，关联评论随汇报级联删除。评论的创建和删除不产生活动，也不更改任务的 `updated_at`。

请求体只允许 `{"content":"..."}`。汇报的 `source`、用户归属和 Agent 密钥归属由 FastAPI 根据已验证身份写入，不接受客户端指定。创建响应的 `actor_name` 使用本次已验证身份的邮箱或 Agent 密钥名称，后续读取会根据保存的操作者 ID，解析关联记录当前的邮箱或名称。改名或邮箱同步会改变已有汇报的显示名称，系统不保存操作发生时的名称快照。迁移前缺少操作者归属的旧汇报返回 `null`，界面只显示 `source`。汇报列表接受 `limit`（1–100）与非负 `offset`，省略 `limit` 时最多返回 100 条。结果按 `created_at` 降序、再按 UUID 降序排序，响应包含 `total`、`limit` 和 `offset`。追加汇报不会更改任务的 `updated_at`。

## 汇报评审 REST API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/reports/{report_id}/reviews` | 读取当前工作区汇报的成员评审；用户和 Agent 均可读 |
| PUT | `/api/reports/{report_id}/review` | 创建或更新当前 Web 用户自己的评审 |

评审请求接受 `score`（1–5 整数）、`verdict`（`approved` 或 `needs_work`）及可选 `note`（最多 1000 字符）。每位用户对同一汇报只有一条评审，重复提交会更新该记录。只有当前工作区的人类成员能写评审，Agent 只能读取。归档汇报仍可读取评审，但不能新增或更新。评审响应包含评审者、评分、判定、评语以及创建和更新时间。接口不计算积分榜，也不提供删除评审的 API。评审不会改变任务版本或 `updated_at`，删除汇报时评审通过外键级联清理。

## 历史与活动 REST API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/history/tasks` | 筛选并分页查询当前工作区的归档任务 |
| GET | `/api/history/tasks/{uuid}` | 只读查询归档时保存的完整任务字段 |
| GET | `/api/history/tasks/{uuid}/reports` | 只读分页查询归档任务的全部汇报 |
| DELETE | `/api/history/tasks/{uuid}` | 清理该任务的汇报与活动，归档任务同时被彻底删除 |
| GET | `/api/activity` | 筛选并分页查询当前工作区的活动 |
| DELETE | `/api/activity/{event_id}` | 删除当前工作区中的单条活动 |

归档时间保存在任务行的 `archived_at`（UTC）字段，空值表示当前任务。归档会保留原任务 ID、全部任务字段、所有汇报和关联活动，归档后任务及其汇报只读。`DELETE /api/tasks/{uuid}?history=keep` 归档任务并产生 `task.deleted` 活动。`history=delete` 物理删除该任务及其汇报和活动。省略 `history` 时沿用旧客户端行为，物理删除整组数据。删除整组历史时，如果任务仍是当前任务，服务端保留任务本身及其状态，只清除全部汇报和活动；如果任务已经归档，则连同归档任务一并物理删除。对其他工作区的 ID 操作按 `404` 处理。历史和活动读取接口支持工作区内的 Web 用户及 Agent，删除任务、清理整组历史和删除单条活动则要求已验证的 Web 用户身份。

`GET /api/history/tasks` 支持 `q`（标题和说明中的不区分大小写字面文本搜索，最多 200 字符）、`limit`（1–200，默认 25）和非负 `offset`，结果按归档时间降序、再按 UUID 降序排序。历史汇报接口的 `limit` 为 1–100、默认 100，同样支持非负 `offset`；分页只限制本次读取，不会截断归档保存的数据。

汇报和活动响应中的 `actor_name` 是展示字段：读取时从当前关联的用户邮箱或 Agent 密钥名称解析，不是发生时的名称快照，名称或邮箱变化会反映到旧记录上。用户 ID 保留实际用户归属。Agent 密钥存续时保留密钥 ID，永久删除密钥时该 ID 会置空，这些历史记录仍保留来源与用户归属，但不再显示该密钥名称。旧汇报中无法确认的归属仍返回 `null`。

`GET /api/activity` 支持 `source`（`user` 或 `agent`）、`event_type`、`task_id`、`limit`（1–100，默认 100）及非负 `offset`。响应中的活动记录包含 `actor_type` 和 `actor_name`。时间使用带时区的 UTC，活动按发生时间降序并以 UUID 降序稳定排序。历史和活动查询始终限定在调用者的工作区内。

活动类型为 `task.created`、`task.updated`、`task.status_changed`、`task.deleted` 和 `report.created`。每次任务或汇报实际发生变更时，对应的活动在同一个数据库事务中提交；活动写入失败时，业务变更也会回滚。状态发生变化的 PATCH 只产生一条 `task.status_changed`，摘要可以列出同次修改的其他字段。没有实际值变化的 PATCH 不更新时间，也不产生活动。活动摘要只保存受控的变更字段及状态前后值，不复制任务说明、汇报正文或密钥。旧任务和旧汇报不会补造活动，服务端也不会根据 `updated_at` 推断过去发生的事件，旧汇报中无法确认的操作者保持未知。活动属于可删除的业务历史，不是不可篡改的安全审计日志。

任务更新、追加汇报、归档和清理整组历史都会锁定目标任务并检查其归档状态。归档任务不能再通过当前任务或汇报写入接口修改。任务操作与活动写入共用事务，两者保持一致。

## 远程 MCP Streamable HTTP

地址：`https://<mcp-host>/mcp`。Worker 只在配置的 MCP hostname 上把精确路径 `/mcp` 路由到腾讯云 Docker 中的 Node MCP Server。客户端必须支持自定义请求头 `Authorization: Bearer <个人 Agent 密钥>`。锁文件当前解析到 `@modelcontextprotocol/sdk` 1.32.1，最高支持的协议版本为 `2025-11-25`（含初始化握手），不声称兼容 `2026-07-28` 的新传输元数据 Header 与语义。HTTP 模式无状态，每个 POST 使用独立的 MCP Transport 并返回 JSON，单个请求体上限为 1 MiB。服务端只接受 POST，GET、DELETE 等方法返回 `405`。未实现会话恢复或 OAuth，只支持 OAuth 的 MCP 客户端可能无法连接。

## MCP 工具

| 工具 | 输入摘要 | 业务行为 |
| --- | --- | --- |
| `list_tasks` | 可选 status、q、sort、limit、offset | 搜索并分页列出 Agent 密钥所属工作区的任务 |
| `list_reports` | task_id（UUID）、可选 limit/offset | 分页读取该工作区任务的汇报 |
| `get_task` | id（UUID） | 读取任务及其默认第一页汇报 |
| `create_task` | title、可选 description | 在 Agent 密钥所属工作区新建任务 |
| `update_task` | id、expected_version、可选 title/description/status/assignee_user_id | 按读取时的版本修改任务和负责人；冲突后 Agent 应重新读取并比较 |
| `add_report` | task_id、content | 追加 Agent 汇报 |
| `list_report_comments` | report_id（UUID）、可选 limit/offset | 分页读取该工作区汇报的评论 |
| `list_report_reviews` | report_id（UUID） | 读取该工作区汇报的人类评审；Agent 只读 |
| `add_report_comment` | report_id（UUID）、content | 为该工作区的当前汇报添加 Agent 评论 |

可选本地 stdio MCP 适配器使用 `TASKLUTEIN_API_TOKEN` 配置个人 Agent 密钥，并通过 FastAPI REST API 访问当前工作区。现有任务 MCP 工具只处理当前任务，不返回或修改归档任务。

API 在请求体超过 64 KiB 时返回 `413`，MCP 使用独立的 1 MiB 请求体限制。API 错误保留 `detail`，并包含 `code` 和 `request_id`。422 的 `detail` 是字段错误数组，不回显被拒绝的输入。每个 API 响应都包含 `X-Request-ID`，Worker 会在转发前覆盖客户端提供的标识。日志只记录请求 ID、路由、方法、状态和耗时，不记录请求正文或凭据。常见状态包括身份缺失或无效的 `401`、未授权或网关凭据无效的 `403`、网关未配置或数据库不可用的 `503`、参数错误的 `422`、当前工作区记录不存在的 `404`。公网 Worker 拒绝非白名单代理 Header 和源站的 3xx 重定向。尚未实现细粒度角色权限、游标分页、接口限流、OAuth 和不可篡改的安全审计日志。

## 数据库升级兼容性

API 启动时不会自动执行迁移。升级旧库时，先应用 `0002_identity_workspace`，让目标用户通过 Cloudflare Access 登录并建立个人工作区，再依次应用 `0003_task_workspace_required`、`0004_task_history`、`0005_report_comments`、`0006_agent_token_hard_delete` 和 `0007_team_review_concurrency`。如果旧共享工作区还遗留未归属任务，维护者必须显式提供该用户的 Access issuer、subject、email 及确认值 `assign-existing-tasks`。

迁移把所有未归属任务及其关联汇报归入这一个工作区，不会推断或拆分归属。`0004_task_history` 将既有任务视为当前任务，不补造历史活动。`0007_team_review_concurrency` 将既有工作区标记为个人工作区，为其 Owner 回填成员关系，并为现有任务初始化版本；既有任务、汇报、评论、活动、Agent 密钥和关联 ID 保持不变。完成迁移后，可以创建团队工作区和评审记录。

`0006_agent_token_hard_delete` 允许永久移除密钥，同时保留汇报、评论和活动，并清空其中指向该密钥的外键。首次归档后，忽略 `archived_at` 的旧版本会重新显示归档任务，因此回退必须保留归档过滤与工作区隔离，移除历史 schema 需要另行审查。完整的迁移要求见[架构文档](ARCHITECTURE.zh-CN.md)。
