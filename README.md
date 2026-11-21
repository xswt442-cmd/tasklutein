<div align="center">
  <img src="icons/tasklutein-mark-transparent.svg" alt="Tasklutein 标志" width="88" height="88">
  <h1>Tasklutein</h1>
  <p><strong>让人和 AI Agent 共用任务与进度</strong></p>
  <p>在个人或团队工作区管理任务，让 MCP Agent 读取任务并提交进度汇报。</p>
  <p>
    <a href="https://tasklutein.xswt.fyi">打开 Tasklutein</a> ·
    <a href="README.en.md">English</a> ·
    <a href="LICENSE">MIT License</a>
  </p>
</div>

## 功能

- **个人与团队工作区**：游客可以浏览公开的前端页面，但只能看到预览，不能执行操作。登录后拥有独立的个人工作区，也可以创建团队、邀请已注册用户并切换工作区。
- **任务管理**：创建和编辑任务，把任务归档或彻底删除，并按状态筛选、搜索、排序和分页查看。
- **工作台与历史**：查看当前任务的数量统计和近期活动。历史页面以只读方式展示已归档的任务和汇报，用户可以清理单条记录或整组记录。
- **团队任务**：从工作区成员中指定任务负责人，按负责人筛选任务，在“待我处理”里查看指派给自己的任务和待评审的汇报。
- **汇报与评审**：添加汇报和评论。工作区成员可以给汇报评分，标记通过或需要返工。
- **MCP Agent**：Agent 密钥绑定到单个工作区，Agent 用它读取和更新任务、修改负责人、提交进度汇报和评论，并读取人类评审。

## 开始使用

1. 打开 [Tasklutein](https://tasklutein.xswt.fyi) 浏览界面。登录 Cloudflare Access 后即可使用个人工作区，也可以到“团队”页面创建团队并邀请已注册用户。
2. 切换到团队工作区后，成员可以共同管理任务、分配负责人、提交汇报和评审。更新任务时会校验版本，发生冲突时先读取最新版本再比较，然后决定是否重新提交。
3. 如需连接 Agent，打开“设置”，选择目标工作区后创建 Agent 密钥，并立即保存明文。密钥创建后无法再次查看明文，只能修改名称和到期时间，或者永久删除。

个人工作区在 Cloudflare Access 验证身份后自动建立。团队 Owner 可以邀请已注册的 Tasklutein 用户，受邀者接受后成为成员。工作区按成员关系隔离，切换工作区不会改动个人工作区的数据。每个 Agent 密钥固定绑定到创建时选定的工作区。成员被移除后，其团队密钥立即失效。

Agent 密钥列表只显示 `tlu_` 前缀及其后的 3 个字符。删除密钥会移除密钥记录，已有的关联汇报、评论和活动仍然保留，但不再显示密钥名称。

## 连接 MCP Agent

远程 MCP 使用部署时配置的专用 MCP 主机，端点为 `https://<mcp-host>/mcp`。在 MCP 客户端中填写该 URL，并在 `Authorization` 请求头中携带 `Bearer <个人 Agent 密钥>`。MCP 主机与 Web 主机分开部署，Web 主机上的 `/mcp` 不提供远程 MCP 服务。客户端必须支持自定义 `Authorization` 请求头。

Agent 可使用以下工具：

- `list_tasks`：按状态或文本筛选并分页列出当前工作区任务。
- `list_reports`：分页读取任务汇报。
- `get_task`：读取任务及其汇报。
- `create_task`：创建任务。
- `update_task`：使用 `expected_version` 修改任务标题、说明、状态或负责人。遇到版本冲突时重新读取并比较，不要直接重试覆盖。
- `add_report`：为任务添加进度汇报。
- `list_report_comments`：分页读取汇报评论。
- `list_report_reviews`：读取人类对汇报的评审。Agent 不能提交评分。
- `add_report_comment`：为汇报添加评论。

服务端根据验证通过的 Web 会话或 Agent 密钥，记录每条汇报的来源。Agent 汇报只记录工作活动，不代表结果经过独立验收。

## 文档

- [HTTP API 与 MCP 工具](docs/development/API.zh-CN.md)
- [架构](docs/development/ARCHITECTURE.zh-CN.md)

## 许可证

[MIT](LICENSE)
