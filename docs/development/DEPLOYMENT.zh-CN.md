# 部署与集成

[English](DEPLOYMENT.en.md) · 简体中文

## 服务部署结构

项目的 Web/Worker 网关与业务服务独立部署。Cloudflare Worker 配置两个 hostname：Web 主机提供 React 静态资源并转发 `/api/*`，MCP 主机只接受 `/mcp`。Worker 把两种入口都转发给经 Cloudflare Tunnel 暴露的 Caddy。FastAPI 处理业务逻辑并写入 PostgreSQL，Node MCP 通过 REST API 调用 FastAPI。

Production 和 Preview 使用独立的 Worker 配置、Tunnel、Compose 项目、网络、数据库卷和网关密钥。服务容器的宿主机端口只绑定 `127.0.0.1` 或 Docker 网络，数据库不向公网开放。正式站点为 [Tasklutein](https://tasklutein.xswt.fyi)。

为 Web hostname 的 `/api/*` 路径创建 Cloudflare Access 自托管应用，启用 One-time PIN 登录，并使用仅允许受邀邮箱的 Allow 策略。更具体的 `/api/health` 应用可以允许公开健康检查。Web 根路径提供公开静态前端，游客只能看到不可操作的界面预览，`GET /api/session/login` 经 Access 验证后把浏览器重定向回首页。为两个 hostname 配置 Worker 路由。Production 的 `WEB_HOST`、`MCP_HOST`、`ACCESS_TEAM_DOMAIN`、`ACCESS_AUD` 和 `ORIGIN_URL` 由 Cloudflare 管理，`wrangler.jsonc` 的 `previews.vars` 为分支 Preview 提供隔离值，Preview 网关 Secret `ORIGIN_GATEWAY_TOKEN` 保存在 Previews Base。API 与 MCP 的 `EDGE_GATEWAY_TOKEN` 使用相同的值。`WEB_ORIGINS` 设置为 Web 的完整 Origin。MCP hostname 不加入浏览器 Access 应用：Worker 只在该主机的精确 `/mcp` 路径接受个人 Agent 密钥，其余路径全部拒绝。向远程客户端开放前，为 MCP hostname 的 `/mcp` 路径配置 Cloudflare 速率限制规则。

Web Access 应用的 `Session Duration` 设置为 30 天，对应的 Allow Policy 使用 `Same as application` 或相同的 30 天时长。全局 Access 会话时长保持不变。30 天的应用会话可以减少重复 OTP 登录，但会延长有效 Cookie 暴露后的可访问时间。退出、到期或清除 Cookie 后都需要重新认证。

不要将网关密钥或 Agent 密钥写入 Git、前端 `VITE_*` 变量或日志。每个用户在设置中创建自己的 Agent 密钥，MCP 服务不使用共享 Agent 凭据。

## 本地检查与 Preview 烟测

从仓库根目录执行：

```sh
npm ci
uv sync --locked
uv run --locked npm run check
uv run --locked python -m pytest -q
uv run --locked ruff check apps/api/app apps/api/tests
docker compose -f deploy/compose.yml --env-file deploy/.env.preview.example config --quiet
```

`npm run build:worker` 执行 Wrangler dry-run，`docker compose config --quiet` 只校验 Compose 配置。二者都不会检查运行中的生产服务。

`npx wrangler preview --name dev` 更新 Web Preview，`npx wrangler preview --name mcp` 更新专用的 MCP Preview，两者也可以由推送 `dev` 触发的 `.github/workflows/deploy-preview.yml` 自动部署（需在 GitHub `preview` 环境配置 `CLOUDFLARE_API_TOKEN`）。

如果 GitHub `preview` 环境另行配置了 `PREVIEW_AUTH_SECRET`（至少 32 个字符），工作流会通过 `wrangler preview --secrets-file` 将其注入两个 Preview 部署，Preview 改用轻量的预览测试认证：浏览器可通过 `/__preview/login` 切换 `owner`（`preview-owner@example.test`）或 `member`（`preview-member@example.test`）的 HMAC 签名 Cookie，脚本则通过 `TASKLUTEIN_PREVIEW_KEY`（请求头 `X-Tasklutein-Preview-Key`）运行 `npm run smoke:preview` 和 `npm run e2e:preview`。该模式仅对 `.preview.` 与本地 hostname 生效，生产域名即使误设该变量也不会启用。未配置 `PREVIEW_AUTH_SECRET` 时，Preview 仍按 `ACCESS_TEAM_DOMAIN` 与 `ACCESS_AUD` 校验 Cloudflare Access，可使用 `TASKLUTEIN_PREVIEW_ACCESS_COOKIE`。

运行 `npm run e2e:preview` 前需将 `TASKLUTEIN_PREVIEW_MCP_URL` 指向专用 MCP Preview 主机，可选配置 `TASKLUTEIN_PREVIEW_WORKSPACE_ID` 或 `TASKLUTEIN_PREVIEW_AGENT_KEY`。未提供 Agent 密钥时，脚本会创建并在结束后删除临时密钥与测试任务。Cookie、预览密钥和工作区 ID 不得写入日志或提交，也不要对 Production 使用 Preview 脚本。

## PostgreSQL 基线与迁移

Docker Compose 新建的数据库卷使用 `apps/api/migrations/0001_init.sql` 初始化，该 Schema 对应 Alembic 的 `0001_baseline`。应用启动时不会自动执行迁移。

- **已有业务表的数据库**：先确认环境、数据卷、完整备份与恢复途径，检查表、列、约束、外键、默认值和索引是否与基线一致。经批准后执行：

  ```sh
  docker compose -f deploy/compose.yml exec -T api alembic stamp 0001_baseline
  ```

- **没有业务表的空数据库**（未执行 Compose 初始化脚本）：经确认后执行：

  ```sh
  docker compose -f deploy/compose.yml exec -T api alembic upgrade head
  ```

已有业务表但没有 `alembic_version` 的数据库不得直接运行 `alembic upgrade head`，以免重复建表。升级应用前，应单独审查并执行对应的数据库迁移。不要重新初始化已有卷，也不要在未经审查时执行 downgrade。

M1.5 工作区迁移需要先将经过核对的旧数据库升级到 `0002_identity_workspace`：

```sh
docker compose -f deploy/compose.yml --env-file deploy/.env exec -T api alembic upgrade 0002_identity_workspace
```

部署兼容该版本的 API 后，让明确指定的旧数据归属用户通过 Cloudflare Access 登录，由 `/api/session/bootstrap` 创建用户和工作区。若仍有未归属的旧任务，维护者在执行 `0003_task_workspace_required` 时必须显式提供该用户准确的 Access issuer、subject 和已验证邮箱。迁移会把所有未归属任务及原汇报归入该用户的工作区，保留记录 ID 和内容。如果身份没有匹配到已启用且已有工作区的用户，迁移会停止。确认值必须为 `assign-existing-tasks`。

在 Bash 会话中交互输入归属信息，再运行迁移并清除环境变量：

```sh
read -r -p 'Legacy owner Access issuer: ' TASKLUTEIN_LEGACY_OWNER_ISSUER
read -r -p 'Legacy owner Access subject: ' TASKLUTEIN_LEGACY_OWNER_SUBJECT
read -r -p 'Legacy owner verified email: ' TASKLUTEIN_LEGACY_OWNER_EMAIL
export TASKLUTEIN_LEGACY_OWNER_ISSUER TASKLUTEIN_LEGACY_OWNER_SUBJECT TASKLUTEIN_LEGACY_OWNER_EMAIL
export TASKLUTEIN_LEGACY_TASKS_CONFIRM=assign-existing-tasks
docker compose -f deploy/compose.yml --env-file deploy/.env exec \
  -e TASKLUTEIN_LEGACY_OWNER_ISSUER -e TASKLUTEIN_LEGACY_OWNER_SUBJECT \
  -e TASKLUTEIN_LEGACY_OWNER_EMAIL -e TASKLUTEIN_LEGACY_TASKS_CONFIRM \
  -T api alembic upgrade 0003_task_workspace_required
unset TASKLUTEIN_LEGACY_OWNER_ISSUER TASKLUTEIN_LEGACY_OWNER_SUBJECT \
  TASKLUTEIN_LEGACY_OWNER_EMAIL TASKLUTEIN_LEGACY_TASKS_CONFIRM
```

核对任务与汇报数量及记录 ID 后，再允许第二个受邀用户写入。如果不存在未归属任务，执行 `0003_task_workspace_required` 时不需要提供上述归属信息。系统会阻止迁移回退到不包含工作区隔离的 `0001_baseline`，应用回退也必须保留工作区范围校验。Production 的迁移和部署仍需要单独授权。

完成 `0003_task_workspace_required` 并核对备份与恢复方案后，先构建包含目标迁移的 API 镜像，再应用 `0004_task_history`，然后更新 API/MCP 服务：

```sh
docker compose -f deploy/compose.yml --env-file deploy/.env build api mcp
docker compose -f deploy/compose.yml --env-file deploy/.env run --rm --no-deps api alembic upgrade 0004_task_history
docker compose -f deploy/compose.yml --env-file deploy/.env up -d api mcp
```

`0004_task_history` 为任务增加可空的归档时间并创建活动表。既有任务仍是当前任务，迁移不会补造历史活动，也不会自动回退。首次归档后，回退版本必须继续过滤归档任务。不要通过 downgrade 或清除业务历史来恢复旧版本。

升级已部署环境时，备份并确认目标环境后，构建包含当前迁移的 API 镜像，再应用后续迁移并更新 API/MCP：

```sh
docker compose -f deploy/compose.yml --env-file deploy/.env build api mcp
docker compose -f deploy/compose.yml --env-file deploy/.env run --rm --no-deps api alembic upgrade head
docker compose -f deploy/compose.yml --env-file deploy/.env up -d --no-deps api mcp
```

`0005_report_comments` 增加汇报评论。`0006_agent_token_hard_delete` 允许物理删除 Agent 密钥，并在保留历史记录的同时清空关联的密钥 ID。

## 发布、备份与恢复

- `dev` 对应开发和 Preview，`main` 对应发布源码。跨环境数据、Token、Worker 回源和 Tunnel 配置必须相互隔离。
- `scripts/deploy-backend.sh` 在目标服务器上按 `db → 备份 → 迁移 → 替换 api/mcp → 健康检查` 的顺序发布本地 checkout 的后端。
  - 默认部署 `deploy` 项目。同机其他栈用 `--project`、`--env-file`、`--compose-file` 指定，只有 `deploy` 会在迁移前备份。
  - 拒绝 root/sudo、脏 checkout（`--allow-dirty` 例外）和组或其他用户可读的 env 文件，并用按项目命名的文件锁避免并发发布。迁移先于替换容器执行，失败时不回退 Schema。
  - 全新数据卷仍需先手工执行 `alembic stamp 0001_baseline`，脚本不会替用户猜测基线。
- `scripts/preview-autodeploy.sh` 由宿主机的 systemd timer 周期性执行，跟随 `dev` 分支。
  - 拉取远端分支，仅在提交变化时把受管 checkout 重置到该提交，再以 `--project tasklutein-preview --env-file deploy/.env.preview` 调用 `scripts/deploy-backend.sh`，成功后清理未标记的镜像。
  - 脚本不需要任何 Secret、入站端口或仓库凭据。失败的提交会被记住，分支不动时不再重复构建。
  - 该 checkout 中的本地改动会被丢弃，`deploy/.env.preview` 等被忽略的文件保留。
- 构建镜像时可以用 `PIP_INDEX_URL` 和 `NPM_CONFIG_REGISTRY` 指定包索引。二者经 Compose build args 传入，默认留空时使用 PyPI 与 npm 官方源，并且只影响构建过程，不写入镜像的运行配置。
- `scripts/production-backup.sh` 创建逻辑备份，`scripts/production-restore-check.sh` 在隔离的临时 PostgreSQL 实例中验证恢复。两者都在目标服务器的受控 Docker 账户中执行，不能用本地 Docker 代替生产恢复验证；异机备份、保留期限和周期性演练由运行环境单独管理。
- Cloudflare Worker 使用 `wrangler.jsonc` 的 `keep_vars` 保留运行时绑定。Production 发布工作流按当前 Cloudflare 配置核验网关密钥类型和公开 HTTP 边界。
- API、MCP、PostgreSQL 的版本、健康、Schema 和备份需分别核对，不要把 GitHub Release 或静态页面返回 200 误判为整个平台部署完成。

发布授权、回滚及逐层验收步骤见 [发布手册](RELEASE.md)。
