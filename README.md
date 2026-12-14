<div align="center">
  <img src="logo/transparent-bg/tasklutein-logo-256.png" alt="Tasklutein 标志" width="88" height="88">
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

- **个人与团队工作区**：游客只能浏览静态预览。登录后可使用个人工作区并创建团队，团队所有者可重命名团队、邀请或撤回已注册用户邀请，非所有者成员可随时退出团队。
- **任务管理**：创建和编辑任务，按状态、负责人或文本筛选、排序和分页查看，并由工作区所有者归档、恢复或彻底删除。
- **概览与历史**：在概览查看任务数量统计与近期动态，在历史页面查看只读归档快照，并由所有者恢复归档任务或清理历史记录。
- **团队协作**：给任务指派成员负责人，并在“待我处理”筛选未完成的指派任务和待评审汇报。
- **汇报与评审**：添加工作汇报和平面评论，人类成员可提交评分和通过或需修改判定。
- **外观配色**：在设置或快捷栏切换鼠尾草、冷岩、暖砚与深松暗色 4 套主题，偏好保存在本地浏览器。
- **MCP Agent**：使用绑定到单个工作区的 Agent 密钥读写任务与汇报、查看成员和历史，并读取人类评审。

## 开始使用

1. 打开 [Tasklutein](https://tasklutein.xswt.fyi) 浏览预览，通过 Cloudflare Access 登录后即可使用个人工作区，或前往“团队”创建团队并邀请已注册用户。
2. 团队成员可共同编辑任务、指派负责人、提交汇报与评审，删除任务、恢复或清除归档及删除活动记录则仅限团队所有者操作。更新任务时校验 `expected_version`，冲突时先读取最新版本再决定是否重提。
3. 如需连接 Agent，在“设置”选择工作区后创建 Agent 密钥并立即保存明文。列表和编辑操作只向创建者本人和团队所有者开放，明文仅创建时显示一次。

个人工作区在 Cloudflare Access 首次登录后自动建立。成员被移除或主动退出团队后，其在未归档任务上的负责人会被清空，已归档快照保持不变，该成员创建的团队密钥也会永久删除。

Agent 密钥列表仅显示 `tlu_` 及紧随其后的 3 个字符。永久删除密钥后，关联汇报、评论和活动保留，但不再显示该密钥名称。

## 连接 MCP Agent

远程 MCP 使用专用主机端点 `https://<mcp-host>/mcp`。客户端需在 `Authorization` 请求头携带 `Bearer <个人 Agent 密钥>`，Web 主机上的 `/mcp` 不提供远程服务。

Agent 可使用以下 15 个工具：

- `get_whoami`：返回当前密钥归属的用户、工作区名称、类型、角色及密钥标识。
- `list_workspace_members`：列出当前工作区成员。
- `get_overview`：读取当前工作区任务计数、个人摘要及近期活动。
- `list_tasks`：按状态、负责人、文本或排序条件分页列出当前任务。
- `get_task`：读取任务详情与首页汇报（扁平返回任务及汇报分页字段）。
- `create_task`：创建任务，可指定初始状态和负责人。
- `update_task`：校验 `expected_version` 修改任务标题、说明、状态或负责人。
- `list_reports`：分页读取任务汇报。
- `add_report`：为当前任务追加进度汇报。
- `list_report_comments`：分页读取汇报评论。
- `add_report_comment`：为当前汇报添加评论。
- `list_report_reviews`：读取汇报的人类评审，Agent 不可提交评分。
- `list_activity`：按类型、来源或任务分页读取工作区活动。
- `list_archived_tasks`：分页查询已归档任务。
- `get_archived_task`：读取单条归档任务的完整快照。

服务端按已验证的 Web 会话或 Agent 密钥记录汇报来源。Agent 汇报仅表示工作记录，不代表经过独立验收。

## 文档

- [HTTP API 与 MCP 工具](docs/development/API.zh-CN.md)
- [架构](docs/development/ARCHITECTURE.zh-CN.md)

## 许可证

[MIT](LICENSE)
