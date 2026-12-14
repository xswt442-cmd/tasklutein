<div align="center">
  <img src="logo/transparent-bg/tasklutein-logo-256.png" alt="Tasklutein mark" width="88" height="88">
  <h1>Tasklutein</h1>
  <p><strong>Tasks and progress shared by people and AI agents</strong></p>
  <p>Manage tasks in personal or team workspaces and let MCP agents read them and report progress.</p>
  <p>
    <a href="https://tasklutein.xswt.fyi">Open Tasklutein</a> ·
    <a href="README.md">简体中文</a> ·
    <a href="LICENSE">MIT License</a>
  </p>
</div>

## Features

- **Personal and team workspaces:** visitors see a static preview; signed-in users receive a personal workspace and can create teams. Team Owners can rename teams and send or withdraw invitations, while non-Owner members can leave teams at any time.
- **Task management:** create and edit tasks, filter by status, assignee, or text, and let workspace owners archive, restore, or permanently delete tasks.
- **Overview and history:** inspect task counts and recent activity in Overview, read archived snapshots in History, and let owners restore archived tasks or clear history.
- **Team collaboration:** assign workspace members to tasks and filter assigned incomplete tasks and unreviewed reports in the Inbox.
- **Reports and reviews:** add progress reports and flat comments; human members can score reports and mark them approved or needing work.
- **Color themes:** switch between Sage, Slate, Sand, and Pine dark themes from Settings or the quick switcher, with preferences stored locally in the browser.
- **MCP agents:** use a workspace-bound Agent key to read and write tasks and reports, inspect members and history, and read human reviews.

## Get started

1. Open [Tasklutein](https://tasklutein.xswt.fyi) to browse the preview, sign in through Cloudflare Access for a personal workspace, or create a team and invite registered users from Team.
2. Team members share task editing, assignments, reports, and reviews, while task deletion, archive restore or clearing, and activity deletion are restricted to team owners. Updates check `expected_version`; reread and compare after a conflict before submitting again.
3. To connect an Agent, select a workspace in Settings, create an Agent key, and save the secret immediately. Listing and editing a key are limited to its creator and team owners, and plaintext is shown only at creation.

A personal workspace is created automatically on first Cloudflare Access sign-in. When a member leaves or is removed, active task assignments are cleared, archived snapshots remain unchanged, and their team keys are permanently deleted.

Agent key lists expose only `tlu_` and the next three characters. Deleting a key removes the key row while keeping associated reports, comments, and activities without displaying the deleted key name.

## Connect an MCP agent

Remote MCP uses the dedicated host endpoint `https://<mcp-host>/mcp`. Clients must send `Authorization: Bearer <personal Agent key>`; `/mcp` on the Web host does not serve remote MCP.

Agents can call these 15 tools:

- `get_whoami`: return the authenticated user, workspace name, kind, role, and key metadata.
- `list_workspace_members`: list members in the bound workspace.
- `get_overview`: read workspace task counts, personal summary counters, and recent activity.
- `list_tasks`: filter and paginate current tasks by status, assignee, text, or sort order.
- `get_task`: read a task and its first page of reports in a flattened response.
- `create_task`: create a task with optional initial status and assignee.
- `update_task`: update title, description, status, or assignee with `expected_version`.
- `list_reports`: read a page of reports for a task.
- `add_report`: append a progress report to a current task.
- `list_report_comments`: read a page of comments on a report.
- `add_report_comment`: add an Agent comment to a current report.
- `list_report_reviews`: read human reviews for a report; Agents cannot submit scores.
- `list_activity`: filter and paginate workspace activity by type, source, or task.
- `list_archived_tasks`: search and paginate archived tasks.
- `get_archived_task`: read a single archived task snapshot.

The server records report attribution from the verified Web session or Agent key. An Agent report records activity and does not constitute independent verification.

## Documentation

- [HTTP API and MCP tools](docs/development/API.en.md)
- [Architecture](docs/development/ARCHITECTURE.en.md)

## License

[MIT](LICENSE)
