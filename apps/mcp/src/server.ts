import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildQuery, createApiClient, type McpApiConfig } from "./api-client";

export type { McpApiConfig };

const READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
} as const;

const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
} as const;

export function createTaskluteinMcpServer(config: McpApiConfig): McpServer {
  const callApi = createApiClient(config);

  const result = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });

  let cachedWorkspaceId: string | undefined;
  async function getWorkspaceId(): Promise<string> {
    if (cachedWorkspaceId) return cachedWorkspaceId;
    const whoami = (await callApi("GET", "/agent/whoami")) as { workspace_id: string };
    cachedWorkspaceId = whoami.workspace_id;
    return cachedWorkspaceId;
  }

  const server = new McpServer({ name: "tasklutein", version: "0.1.3" });

  server.registerTool("get_whoami", {
    description: "Inspect the current Agent key identity, bound workspace, and role.",
    annotations: READ_ANNOTATIONS,
  }, async () => result(await callApi("GET", "/agent/whoami")));

  server.registerTool("list_workspace_members", {
    description: "List members of the current workspace (for looking up assignee_user_id).",
    annotations: READ_ANNOTATIONS,
  }, async () => {
    const workspaceId = await getWorkspaceId();
    return result(await callApi("GET", `/workspaces/${workspaceId}/members`));
  });

  server.registerTool("get_overview", {
    description: "Read workspace task counts, pending counts, and recent activities.",
    annotations: READ_ANNOTATIONS,
  }, async () => result(await callApi("GET", "/overview")));

  server.registerTool("list_tasks", {
    description: "List tasks in the Tasklutein workspace, optionally filtered and paginated (default limit 50).",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      status: z.enum(["todo", "in_progress", "done"]).optional(),
      assignee: z.union([z.enum(["me", "unassigned"]), z.string().uuid()]).optional(),
      q: z.string().trim().max(200).optional(),
      sort: z.enum(["updated_desc", "created_desc"]).optional(),
      limit: z.number().int().min(1).max(200).optional(),
      offset: z.number().int().min(0).optional(),
    },
  }, async ({ status, assignee, q, sort, limit, offset }) => {
    const effectiveLimit = limit ?? 50;
    const query = buildQuery({ status, assignee, q, sort, limit: effectiveLimit, offset });
    return result(await callApi("GET", "/tasks" + query));
  });

  server.registerTool("list_reports", {
    description: "List a task's progress reports, optionally paginated.",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      task_id: z.string().uuid(),
      limit: z.number().int().min(1).max(100).optional(),
      offset: z.number().int().min(0).optional(),
    },
  }, async ({ task_id, limit, offset }) => {
    const query = buildQuery({ limit, offset });
    return result(await callApi("GET", "/tasks/" + task_id + "/reports" + query));
  });

  server.registerTool("get_task", {
    description: "Read a task and its progress reports (flattened response; includes up to the latest 100 reports, use list_reports to paginate beyond 100).",
    annotations: READ_ANNOTATIONS,
    inputSchema: { id: z.string().uuid() },
  }, async ({ id }) => {
    const [taskEnvelope, reportsPage] = await Promise.all([
      callApi("GET", "/tasks/" + id) as Promise<{ task: unknown }>,
      callApi("GET", "/tasks/" + id + "/reports") as Promise<{
        reports: unknown[];
        total: number;
        limit: number;
        offset: number;
      }>,
    ]);
    return result({
      task: taskEnvelope.task,
      reports: reportsPage.reports,
      reports_total: reportsPage.total,
      reports_limit: reportsPage.limit,
      reports_offset: reportsPage.offset,
    });
  });

  server.registerTool("create_task", {
    description: "Create a Tasklutein task.",
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      title: z.string().trim().min(1).max(120),
      description: z.string().max(4000).optional(),
      status: z.enum(["todo", "in_progress", "done"]).optional(),
      assignee_user_id: z.string().uuid().optional(),
    },
  }, async ({ title, description, status, assignee_user_id }) =>
    result(
      await callApi("POST", "/tasks", {
        title,
        description: description ?? "",
        ...(status !== undefined ? { status } : {}),
        ...(assignee_user_id !== undefined ? { assignee_user_id } : {}),
      }),
    ));

  server.registerTool("update_task", {
    description: "Update a task using the version returned by list_tasks or get_task. If the API reports a version conflict, reread and compare before deciding whether to submit again. Only mark done when work has been verified.",
    annotations: { ...WRITE_ANNOTATIONS, destructiveHint: true },
    inputSchema: z
      .object({
        id: z.string().uuid(),
        expected_version: z.number().int().min(1),
        assignee_user_id: z.string().uuid().nullable().optional(),
        title: z.string().trim().min(1).max(120).optional(),
        description: z.string().max(4000).optional(),
        status: z.enum(["todo", "in_progress", "done"]).optional(),
      })
      .refine(
        (input) =>
          input.title !== undefined ||
          input.description !== undefined ||
          input.status !== undefined ||
          input.assignee_user_id !== undefined,
        { message: "Provide at least one field to update (title, description, status, or assignee_user_id)." },
      ),
  }, async ({ id, ...changes }) => result(await callApi("PATCH", "/tasks/" + id, changes)));

  server.registerTool("add_report", {
    description: "Append a factual task progress report, describing work actually performed and verified.",
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      task_id: z.string().uuid(),
      content: z.string().trim().min(1).max(8000),
    },
  }, async ({ task_id, content }) =>
    result(await callApi("POST", "/tasks/" + task_id + "/reports", { content })));

  server.registerTool("list_report_comments", {
    description: "List comments on a progress report, optionally paginated.",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      report_id: z.string().uuid(),
      limit: z.number().int().min(1).max(100).optional(),
      offset: z.number().int().min(0).optional(),
    },
  }, async ({ report_id, limit, offset }) => {
    const query = buildQuery({ limit, offset });
    return result(await callApi("GET", "/reports/" + report_id + "/comments" + query));
  });

  server.registerTool("list_report_reviews", {
    description: "Read human reviews for a progress report. Reviews are read-only for Agents.",
    annotations: READ_ANNOTATIONS,
    inputSchema: { report_id: z.string().uuid() },
  }, async ({ report_id }) =>
    result(await callApi("GET", "/reports/" + report_id + "/reviews")));

  server.registerTool("add_report_comment", {
    description: "Add a comment to a progress report.",
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      report_id: z.string().uuid(),
      content: z.string().trim().min(1).max(2000),
    },
  }, async ({ report_id, content }) =>
    result(await callApi("POST", "/reports/" + report_id + "/comments", { content })));

  server.registerTool("list_activity", {
    description: "List workspace activity events, optionally filtered by event_type, source, or task_id.",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      event_type: z
        .enum(["task.created", "task.updated", "task.status_changed", "task.deleted", "report.created"])
        .optional(),
      source: z.enum(["user", "agent"]).optional(),
      task_id: z.string().uuid().optional(),
      limit: z.number().int().min(1).max(100).optional(),
      offset: z.number().int().min(0).optional(),
    },
  }, async ({ event_type, source, task_id, limit, offset }) => {
    const query = buildQuery({ event_type, source, task_id, limit, offset });
    return result(await callApi("GET", "/activity" + query));
  });

  server.registerTool("list_archived_tasks", {
    description: "List archived tasks in the workspace, optionally filtered by search query.",
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      q: z.string().trim().max(200).optional(),
      limit: z.number().int().min(1).max(200).optional(),
      offset: z.number().int().min(0).optional(),
    },
  }, async ({ q, limit, offset }) => {
    const query = buildQuery({ q, limit, offset });
    return result(await callApi("GET", "/history/tasks" + query));
  });

  server.registerTool("get_archived_task", {
    description: "Read an archived task snapshot and its progress reports (flattened; up to 100 reports).",
    annotations: READ_ANNOTATIONS,
    inputSchema: { id: z.string().uuid() },
  }, async ({ id }) => {
    const [taskEnvelope, reportsPage] = await Promise.all([
      callApi("GET", "/history/tasks/" + id) as Promise<{ task: unknown }>,
      callApi("GET", "/history/tasks/" + id + "/reports") as Promise<{
        reports: unknown[];
        total: number;
        limit: number;
        offset: number;
      }>,
    ]);
    return result({
      task: taskEnvelope.task,
      reports: reportsPage.reports,
      reports_total: reportsPage.total,
      reports_limit: reportsPage.limit,
      reports_offset: reportsPage.offset,
    });
  });

  return server;
}
