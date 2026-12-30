# 贡献与验证

[English](CONTRIBUTING.en.md) · 简体中文

## Git 工作流

`dev` 是日常开发分支，`main` 作为发布分支。功能变更通过 PR 合入，PR 中要描述变更原因、用户影响、测试证据以及部署和迁移风险。不要把 CI 通过写成已经上线。切分支、commit、push、merge、reset 和部署都需要明确的操作指令。请先阅读根目录的 `AGENTS.md` 和架构文档。

## TypeScript、Worker 与 MCP

本地开发需要 Node.js 26.13.0 或更高版本（推荐 26 LTS）、Python 3.12+ 和 `uv`。JavaScript 与 Python 的锁文件分别为 `package-lock.json` 和 `uv.lock`。浏览器工作流测试会启动本机的 FastAPI，并使用独立的文件版 SQLite。在仓库根目录执行：

```sh
npm ci
uv sync --locked
uv run --locked npm run check
```

`uv run` 为浏览器工作流测试提供项目的 Python 环境。当前部署的 Docker 镜像和 CI 仍通过 `apps/api/requirements*.txt` 安装依赖。修改 Python 依赖时，需要同步维护其中的兼容版本约束。

`npm run check` 包含 TypeScript、Vitest、MCP stdio 握手、双语文档、Vite Assets 构建和 `wrangler deploy --dry-run`，**不执行云端部署**。其中 Vitest 通过真实 HTTP 调用 FastAPI，并使用隔离的 SQLite。`tests/edge.test.ts` 测试 Worker 网关的鉴权和 Header，`tests/mcp-http.test.ts` 使用真实的 MCP HTTP Client 检查工具和分页。如果修改工具契约，必须同时更新测试和文档。变更依赖时要一并更新 `package-lock.json`。

## FastAPI 与数据库

根目录 `pyproject.toml` 由 `uv` 管理运行与开发依赖，`.python-version` 指定 Python 3.12。在仓库根目录执行：

```sh
uv sync --locked
uv run --locked python -m pytest -q
uv run --locked ruff check apps/api/app apps/api/tests
```

本地启动 FastAPI 时，先从 `apps/api/.env.example` 创建被 Git 忽略的 `apps/api/.env`，在其中配置隔离的 PostgreSQL `DATABASE_URL` 和开发用 `EDGE_GATEWAY_TOKEN`。对**空的本地数据库**执行 `uv run --env-file apps/api/.env alembic -c apps/api/alembic.ini upgrade head`，再运行 `uv run --env-file apps/api/.env uvicorn app.main:app --app-dir apps/api --host 127.0.0.1 --port 8000`。可以用 DBeaver 或 `psql` 查看同一个数据库。本地 Vite 代理不提供 Cloudflare Access 身份验证。要手动测试真实的浏览器登录，请使用受 Access 保护的 Preview；隔离的本地 API/MCP 流程由集成测试覆盖。不要创建共享的 Web 或 Agent 开发令牌。已有 SQL 初始化表的数据库不能直接当成空库运行迁移。

API 行为测试使用隔离的 SQLite，PostgreSQL 迁移测试只在显式命名的 `*_test` 专用数据库中创建和清理表。GitHub Actions 使用临时的 PostgreSQL 17 服务，并要求迁移集成测试必须运行。需要本地 PostgreSQL 时，显式配置：

```powershell
$env:TASKLUTEIN_TEST_DATABASE_URL = 'postgresql+psycopg://tasklutein_test:<本机测试密码>@127.0.0.1:5432/tasklutein_test'
$env:TASKLUTEIN_TEST_DATABASE_NAME = 'tasklutein_test'
$env:TASKLUTEIN_ALLOW_POSTGRES_TEST_RESET = '1'
python -m pytest -q
```

测试夹具会核对 URL 中的本机主机和 `*_test` 数据库名，并要求显式允许重置，随后删除该数据库中的 Tasklutein 表。这些配置不得指向 Production 或 Preview。API 测试覆盖个人与团队隔离、已注册用户的邀请与接受、成员移除和 Agent 密钥权限、负责人校验与清理。它同时验证汇报评审的权限和级联、乐观锁错误处理及事务回滚。PostgreSQL 测试验证 Alembic 升级、旧数据保留、并发首次登录、相同任务版本的并发写入，以及成员移除与负责人修改的竞态。它还覆盖汇报、归档、删除和历史清理之间的事务结果。SQLite 不实现 PostgreSQL 的行锁。SQLite 测试通过不能证明并发语义正确，也不能证明 Docker、Tunnel 或在线服务部署正常。

Alembic 基线：全新的空 PostgreSQL 执行 `alembic upgrade head`。用旧版 `apps/api/migrations/0001_init.sql` 建立的数据库必须先检查并确认符合 `0001_baseline`，再由维护者运行 `alembic stamp 0001_baseline`。已有共享工作区时，先应用 `0002_identity_workspace`，让维护者指定的旧数据归属用户通过 Cloudflare Access 建立工作区。然后设置迁移要求的目标身份与确认值，执行 `0003_task_workspace_required`，再依次升级到 `0007_team_review_concurrency`。`0007_team_review_concurrency` 保留既有业务行和 ID，把旧工作区标记为个人工作区，回填 Owner 成员，并将任务版本从 `1` 开始。不得给未核对的数据库直接运行 stamp，也不要在应用启动时自动执行迁移。

## 文档与安全

中文和英文的 README、架构、API、部署和贡献指南成对维护。**CHANGELOG.md 为单文件中英双语**，`docs/development/RELEASE.md` 记录维护者发布流程，GitHub Release 从对应 Tag 的 `CHANGELOG.md` 自动生成双语说明。后端、Worker 或 MCP 的用户可见配置需要两种语言同步。禁止提交 `.env`、`.dev.vars`、Token、私有数据库内容、带 Authorization Header 的请求日志或个人机器专属配置。

## 发布与回滚

`.github/workflows/ci.yml` 在 `dev`、`main` 和 PR 上验证代码。`.github/workflows/publish.yml` 在显式推送符合版本号、位于 `main` 历史中的 Tag 后校验并创建 GitHub Release，**不自动部署基础设施**。Worker 使用 `wrangler.jsonc` 和 `apps/web/dist` 部署到 Cloudflare，FastAPI、PostgreSQL 和远程 MCP 部署到腾讯云 Docker。这两层必须分别显式发布并验收，具体流程见 [`RELEASE.md`](RELEASE.md)。当前没有自动 SSH/CD、数据库迁移执行器或 OAuth。部署前要确认源站密钥、容器状态、备份和安全组，故障时应用与 Schema 分别回滚。
