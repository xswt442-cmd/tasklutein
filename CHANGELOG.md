# 更新日志 / Changelog

记录每个版本已交付的功能、修复以及兼容性和升级影响。GitHub Release 从对应标签的本文件自动生成。

This file records shipped features, fixes, compatibility changes, and upgrade requirements. GitHub Release notes are generated from the tagged version section.

## [Unreleased]

### 简体中文

**兼容性**
- Node.js 最低版本提升至 26.13.0（26 LTS）；同步更新本地开发要求、CI、发布流程和 MCP 服务运行镜像。

### English

**Compatibility**
- Raise the minimum Node.js version to 26.13.0 (26 LTS), aligning local development requirements, CI, release workflows, and the MCP service runtime image.

## [0.2.0] - 2026-12-08

### 简体中文

**新增**
- 新增团队重命名（`PATCH /api/workspaces/{id}`）、撤回待处理邀请（`DELETE /api/workspaces/{id}/invitations/{invitation_id}`）、成员主动退队（`POST /api/workspaces/{id}/leave`）和归档任务恢复（`POST /api/history/tasks/{id}/restore`）。
- 支持在 `POST /api/tasks` 直接指定负责人，并扩展 `/api/overview` 与 `/api/inbox` 的筛选和计数能力。
- MCP 服务新增 `get_whoami`、`list_workspace_members`、`get_overview`、`list_activity`、`list_archived_tasks`、`get_archived_task` 6 个只读工具（共 15 个工具）以及 HTTP `/health` 健康检查接口。
- 前端新增 4 套配色主题（鼠尾草、冷岩、暖砚与深松暗色模式）及首绘前防闪烁加载，并增加任务状态标签与 `Agent` 来源标识。
- 新增 `.github/workflows/deploy-preview.yml`，推送 `dev` 时自动部署 Preview Worker；并支持可选的 `PREVIEW_AUTH_SECRET` 预览测试认证模式（仅限 `.preview.` 与本地域名）。

**改进**
- 拆分后端 API 与前端页面和组件模块，将原生 `window.confirm` 全部替换为模态 `ConfirmDialog` 并补全焦点与弹窗报错处理；活动记录新增 `task_is_archived` 以便前端按任务当前状态跳转详情。
- 修复任务详情页桌面端两列布局错位与概览页移动端 2×2 统计卡片对称排版。
- 新增 `scripts/deploy-backend.sh`，在服务器上按 `db → 备份 → 迁移 → 替换 api/mcp → 健康检查` 的顺序发布后端，失败时输出当前步骤和上一版镜像 ID，并在 Compose 中设置日志轮转上限。
- 新增 `scripts/preview-autodeploy.sh`，由宿主机 systemd timer 跟随 `dev` 自动发布 Preview 后端：仅在提交变化时部署，不重复构建失败提交，成功后清理未标记镜像。`scripts/deploy-backend.sh` 支持 `--project`、`--env-file` 和 `--compose-file`，仅 Production 会在迁移前备份。
- Preview 的 `/api/*` 改由 Cloudflare Access 保护：使用 `cloudflare` 身份提供方登录（已登录 Cloudflare 时无需验证码），策略仅放行维护者邮箱，会话时长 720 小时。`deploy-preview.yml` 部署后只跑无需身份的边界烟测，需要身份的 `e2e:preview` 由维护者本地手动执行。
- 镜像构建支持 `PIP_INDEX_URL` 和 `NPM_CONFIG_REGISTRY` 构建参数，网络受限的宿主机可改用其他包索引，留空时保持原有行为。

**修复**
- 修复后端网关中间件缺失或过短 `EDGE_GATEWAY_TOKEN` 未阻断、`PUT` 评审预检、非 Bearer 401 `WWW-Authenticate` 缺失、分块请求体大小校验及跨工作区时间序列化格式不一致问题。
- 修复成员退队或被移除时误清空归档快照负责人及旧密钥未彻底清除的问题。
- 修复 Edge Worker 对畸形 `Host`、无效配置和 `/api/.../` 尾斜杠的处理。

**安全**
- 团队内收紧权限边界：删除或归档任务、恢复或清除归档及删除活动记录限制为所有者操作，Agent 密钥对创建者本人和所有者隔离，评论删除限制为作者或所有者，Edge 错误与重定向响应附带 `nosniff` 与 `no-store`。
- 将 `body-parser`、`fast-uri` 和 `qs` 更新至已修复版本，修复压缩请求解析拒绝服务、URI scheme 编码歧义和逗号数组序列化异常，并同步更新受影响的 Wrangler、Miniflare、Vitest 和 Undici 依赖。

**兼容性**
- MCP `get_task` 返回拍平后的 `{ task, reports, reports_total, reports_limit, reports_offset }`，移除原先多余的 `task.task` 嵌套层。
- `DELETE /api/history/tasks/{id}` 对活跃任务返回 `409 task_not_archived`，`GET /api/inbox` 默认排除 `done` 任务（传入 `include_done=true` 可包含）。
- 权限收紧：`Member` 调用所有者专属写接口或越权管理他人 Agent 密钥与评论将返回 `403`。本版本无数据库迁移，沿用 `0.1.3` 的表结构。

### English

**Added**
- Add team renaming (`PATCH /api/workspaces/{id}`), pending invitation withdrawal (`DELETE /api/workspaces/{id}/invitations/{invitation_id}`), member self-leave (`POST /api/workspaces/{id}/leave`), archived task restore (`POST /api/history/tasks/{id}/restore`), `assignee_user_id` on `POST /api/tasks`, and expanded `/api/overview` and `/api/inbox` filters and counters.
- Add 6 read-only MCP tools (`get_whoami`, `list_workspace_members`, `get_overview`, `list_activity`, `list_archived_tasks`, `get_archived_task`, totaling 15 tools) and the HTTP MCP `/health` endpoint.
- Add 4 frontend color themes (Sage, Slate, Sand, and Pine dark mode) with pre-paint initialization, plus semantic task status and `Agent` source badges.
- Add `.github/workflows/deploy-preview.yml` to auto-deploy Preview Workers on `dev` pushes, and support optional `PREVIEW_AUTH_SECRET` test auth mode restricted to `.preview.` and local hostnames.

**Improved**
- Modularize backend API and frontend components, replace all native `window.confirm` calls with `ConfirmDialog` (with focus management and inline errors), include `task_is_archived` in activity records for accurate routing, fix the desktop 2-column task-detail layout, and align the mobile 2×2 overview stats grid.
- Add `scripts/deploy-backend.sh` to release the backend on the server in the order `db → backup → migrations → replace api/mcp → health check`, reporting the current step and the previous image ID on failure; cap log size for the API, MCP, and Tunnel containers in Compose.
- Add `scripts/preview-autodeploy.sh` to release the Preview backend from a host systemd timer that follows `dev`: it deploys only when the commit changes, does not rebuild a failed commit, and prunes untagged images after success; `scripts/deploy-backend.sh` accepts `--project`, `--env-file`, and `--compose-file`, and only Production is backed up before migrating.
- Protect Preview `/api/*` with Cloudflare Access using the `cloudflare` identity provider (no one-time code when Cloudflare is already signed in), an allow policy limited to the maintainer's email, and a 720-hour session. `deploy-preview.yml` runs only identity-free boundary checks after deploying; the authenticated `e2e:preview` runs locally.
- Image builds accept `PIP_INDEX_URL` and `NPM_CONFIG_REGISTRY` build args so a host with a restricted network can use another package index; leaving them empty keeps the previous behavior.

**Fixed**
- Fix missing fail-closed check on short `EDGE_GATEWAY_TOKEN`, `PUT` review CORS preflight, non-Bearer `401` `WWW-Authenticate` header, chunked request body size checks, and UTC ISO-8601 `Z` timestamp serialization.
- Preserve archived task assignee snapshots and hard-delete team Agent keys when a member leaves or is removed; fix Edge Worker validation for malformed `Host`, invalid configuration, and `/api/.../` trailing slashes.

**Security**
- Tighten team workspace permissions: task deletion, archive restore or clearing, and activity deletion require workspace `owner`; Agent keys are isolated to their creator or `owner`; comment deletion is limited to the author or `owner`; Edge error/redirect responses include `nosniff` and `no-store`.
- Update `body-parser`, `fast-uri`, and `qs` to patched versions, addressing compressed-request parsing DoS, URI scheme decoding ambiguity, and comma-array serialization exceptions; update the affected Wrangler, Miniflare, Vitest, and Undici development-tool dependencies.

**Compatibility**
- MCP `get_task` now returns a flattened `{ task, reports, reports_total, reports_limit, reports_offset }` payload without the extra `task.task` wrapper.
- `DELETE /api/history/tasks/{id}` returns `409 task_not_archived` for active tasks; `GET /api/inbox` excludes `done` tasks by default unless `include_done=true` is passed.
- Tightened team permissions return `403` when a non-owner attempts owner-only actions or modifies another user's Agent key or comment. No database migrations are added beyond `0.1.3`.

## [0.1.3] - 2026-10-25

### 简体中文

**新增**
- 每条进度汇报支持工作区范围内的平面评论；Web 用户和 Agent 可读取、添加评论，只有 Web 用户可删除。评论不产生活动或修改任务更新时间，删除报告或任务时评论随之清除。
- MCP 新增 `list_report_comments` 和 `add_report_comment` 工具。
- 支持团队工作区、已注册用户邀请与成员管理；可按工作区分配任务，并在“待我处理”中查看待办任务和待评审汇报。
- 支持人类成员评分和验收工作汇报；MCP Agent 可读取评审但不能代人评分。
- 任务更新带有版本检查；MCP 新增 `list_report_reviews`，任务工具返回版本供 Agent 在更新时提交。

**改进**
- 游客可以浏览不可操作的前端预览；仅 `/api/*` 要求 Cloudflare Access 登录，已登录用户仍可使用原有工作区功能。
- Agent 密钥现在可永久删除并立即失效；关联汇报、评论和活动保留，但解除与该密钥的关联。
- Agent 密钥固定绑定到创建时选定的工作区；移除成员会立即使其在该团队创建的密钥失效，并安全清理其任务负责人。

**兼容性**
- `PATCH /api/tasks/{id}` 现在必须包含 `expected_version`；缺少版本返回 `428`，过期版本返回 `409 task_version_conflict`。MCP `update_task` 同样要求该参数，调用方应在冲突后重新读取并比较。

**升级说明**
- 现有数据库需在前置迁移后依次应用 `0005_report_comments`、`0006_agent_token_hard_delete` 和 `0007_team_review_concurrency`；该迁移保留现有工作区和业务记录，将旧工作区标记为个人空间、回填 Owner 成员，并将既有任务版本初始化为 `1`。迁移不会随 API 启动自动运行，`0005_report_comments` 不支持降级。
- 升级前已撤销的 Agent 密钥会继续列出，直到用户删除。

### English

**Added**
- Add workspace-scoped flat comments to progress reports. Web users and Agents can read and add comments; only Web users can delete them. Comments do not create activity or update task timestamps, and are removed with their report or task.
- Add the MCP tools `list_report_comments` and `add_report_comment`.
- Add team workspaces, invitations for registered users, and membership management; tasks can be assigned within a workspace, and the Inbox lists assigned work and reports awaiting review.
- Let human workspace members score and review reports; MCP Agents can read reviews but cannot score on a person's behalf.
- Add optimistic task versions and expose them in task responses; add the MCP tool `list_report_reviews`.

**Improved**
- Guests can browse a non-interactive frontend preview; Cloudflare Access protects only `/api/*`, while signed-in users retain the existing workspace features.
- Agent keys can now be permanently deleted and immediately disabled; associated reports, comments, and activities remain with their key references cleared.
- Agent keys are bound to the workspace selected at creation. Removing a member immediately invalidates their key for that team and safely clears their task assignments.

**Compatibility**
- `PATCH /api/tasks/{id}` now requires `expected_version`; a missing version returns `428`, and a stale version returns `409 task_version_conflict`. MCP `update_task` requires the same parameter, and callers should reread and compare after a conflict.

**Upgrade notes**
- For an existing database, apply `0005_report_comments`, `0006_agent_token_hard_delete`, and `0007_team_review_concurrency` in order after the prerequisite migrations. The last migration preserves existing workspaces and business records, marks old workspaces as personal, backfills Owner memberships, and initializes existing task versions to `1`. Migrations do not run automatically when the API starts, and `0005_report_comments` does not support downgrade.
- Agent keys revoked before the upgrade remain listed until the user deletes them.

## [0.1.2] - 2026-10-19

### 简体中文

**新增**
- 通过 Cloudflare Access 验证 Web 用户，并为每个用户建立独立个人工作区；任务、汇报、Overview 和 Agent 密钥按工作区隔离。
- 在设置中创建、查看元数据并撤销个人 Agent 密钥；密钥明文仅在创建时显示一次，可设置到期时间。
- 将 Web API 与远程 MCP 分到不同 Worker hostname；MCP 仅在专用主机的 `/mcp` 路径接受个人 Agent 密钥。
- 新增历史页面，支持保留完整任务快照、查看归档任务的全部工作汇报，并按类型、来源和任务筛选活动记录。
- 记录任务创建、更新、状态变化、归档和工作汇报活动；Overview 显示最近活动，并允许删除单条活动或清理整组历史。报告与活动保留已验证操作者的 ID 关联；`actor_name` 读取时解析为当前邮箱或 Agent Key 名称，改名会改变旧记录的显示名称。

**改进**
- 将真实任务或汇报变更与活动记录放在同一数据库事务中；无实际值变化的任务更新不改更新时间，也不生成活动。
- Agent 密钥支持编辑名称和到期时间；列表只回显 `tlu_` 后的 3 个字符，撤销后保留记录和状态。

**修复**
- 将 Agent Key 工作区外键的 ORM 约束名与既有 PostgreSQL 迁移生成的约束名对齐；该元数据修正不需要新增数据库迁移或改动数据。

**升级说明**
- 将既有数据库按顺序升级：应用 `0002_identity_workspace`，由目标用户通过 Access 登录建立工作区；若旧共享工作区仍有未归属任务，维护者须在运行 `0003_task_workspace_required` 时提供该用户的 Access issuer、subject、已验证邮箱及确认值 `assign-existing-tasks`。迁移会将任务和汇报归入该工作区，不推断或拆分归属；旧汇报无法恢复的用户及密钥归属保持为空。最后应用 `0004_task_history`。迁移不会随 API 启动自动执行。
- `0004_task_history` 会将已有任务保留为当前任务，不补造历史活动。
- `DELETE /api/tasks/{id}` 省略 `history` 时仍沿用原有永久删除行为；新版 Web 界面会明确询问是否保留历史。

### English

**Added**
- Authenticate Web users through Cloudflare Access and create an isolated personal workspace for each user; tasks, reports, Overview data, and Agent keys are scoped to that workspace.
- Create, inspect metadata for, and revoke personal Agent keys in Settings; plaintext is displayed only at creation, with optional expiry.
- Split the Web API and remote MCP across separate Worker hostnames; personal Agent keys are accepted for MCP only at `/mcp` on its dedicated host.
- Added a History page for preserving complete task snapshots, reading all archived reports, and filtering activity by type, source, and task.
- Recorded task creation, updates, status changes, archiving, and report creation; Overview shows recent activity, and users can delete one activity or clear a task's history group. Reports and activities retain verified actor ID associations; `actor_name` resolves to the current email or Agent key name when read, so renames change the displayed name on older records.

**Improved**
- Commit each real task or report change with its activity record in one database transaction; no-op task updates neither change the timestamp nor create activity.
- Agent keys can be edited and revoked; lists expose only three key characters after `tlu_` and retain revoked records with their status.

**Fixed**
- Aligned the ORM foreign key name for Agent-key workspaces with the constraint name generated by the existing PostgreSQL migration; this metadata correction requires no schema migration or data change.

**Upgrade notes**
- Upgrade an existing database in order: apply `0002_identity_workspace` and have the intended owner sign in through Access to create a workspace. If unassigned tasks remain in the former shared workspace, the maintainer must provide that user's Access issuer, subject, verified email, and the confirmation value `assign-existing-tasks` when applying `0003_task_workspace_required`. The migration assigns the tasks and reports to that workspace without inferring or splitting ownership; unrecoverable user and key attribution on legacy reports remains unset. Then apply `0004_task_history`. Migrations do not run automatically at API startup.
- `0004_task_history` leaves existing tasks current and does not fabricate historical activity.
- Omitting `history` from `DELETE /api/tasks/{id}` retains the previous permanent-deletion behavior; the updated Web interface asks users to choose whether to preserve history.

## [0.1.1] - 2026-10-18

### 简体中文

**新增**
- 新增响应式工作台，包括 Overview 统计、任务列表和详情；支持任务搜索、状态筛选、排序、分页以及 URL 保留筛选条件。
- 任务与汇报 API 支持稳定分页、筛选和全工作区统计；MCP 新增 `list_reports` 工具。
- 为 PostgreSQL 引入 Alembic 版本化迁移基线及 PostgreSQL 17 集成测试。

**改进**
- API 与 Worker 支持跨层 Request ID；增加请求日志、受保护的数据库就绪检查与数据库连接超时。
- 为 REST 和 MCP 分别设置请求体大小限制（64 KiB 与 1 MiB），并统一异常响应的安全响应头。

**升级说明**
- 已有 PostgreSQL 数据库需要先核对结构，再由维护者登记 Alembic 基线；应用启动时不会自动运行迁移。
- 当前使用单一共享工作区，Web 和 Agent 令牌都具备全工作区任务访问权限。

### English

**Added**
- Added a responsive console with Overview, task list and detail views, search, status filters, sorting, pagination, and URL-persisted filters.
- Added stable task/report pagination and filtering, workspace-wide totals, and the MCP `list_reports` tool.
- Added an Alembic migration baseline and PostgreSQL 17 integration tests.

**Improved**
- Added cross-layer request IDs, request logging, protected database readiness checks, and database connection timeouts.
- Applied separate REST (64 KiB) and MCP (1 MiB) request body limits and consistent security headers on unexpected errors.

**Upgrade notes**
- Existing PostgreSQL databases require schema verification before an operator records the Alembic baseline; migrations do not run automatically on application startup.
- The product uses one shared workspace; Web and Agent tokens can access every task in that workspace.

## [0.1.0] - 2026-10-15

### 简体中文

首个公开版本。

**新增**
- 提供 React 任务管理界面，支持创建、查询、编辑、删除、状态筛选及用户与 Agent 的进度汇报。
- Cloudflare Worker 提供静态资源与 `/api/*`、`/mcp` 公网入口；FastAPI 与 PostgreSQL 负责业务和持久化。
- MCP 提供本地 stdio 和远程 Streamable HTTP 传输，支持任务读取、创建、更新与报告提交。
- 提供 Docker Compose、Caddy、Cloudflare Tunnel 部署配置以及独立 Web/Agent 令牌和网关密钥。

**改进**
- 改善任务编辑、汇报来源归属、错误提示、表单可访问性和连接状态显示。
- Worker 保护回源密钥绑定并强制安全的 HTTP 处理；增加生产 PostgreSQL 逻辑备份和隔离恢复工具。

**使用限制**
- 单一共享工作区；尚不提供独立用户账户、精细权限或 MCP OAuth。
- 远程 MCP 使用无状态 HTTP 传输；数据库迁移由维护者操作。

### English

Initial public release.

**Added**
- Added a React task interface with CRUD, status filters, and human/Agent progress reports.
- Cloudflare Worker serves static assets and public `/api/*` and `/mcp` ingress; FastAPI and PostgreSQL own business logic and persistence.
- Added local stdio and remote Streamable HTTP MCP transports for task reads, creation, updates, and reporting.
- Added Docker Compose, Caddy, Cloudflare Tunnel, separate Web/Agent tokens, and a gateway secret.

**Improved**
- Improved task editing, server-verified report attribution, error handling, form accessibility, and connection status.
- Hardened Worker origin binding preservation and HTTP handling, with PostgreSQL logical backup and isolated restore tools.

**Limitations**
- One shared workspace, without individual user accounts, fine-grained authorization, or MCP OAuth.
- Remote MCP uses stateless HTTP transport; database migrations require an operator.
