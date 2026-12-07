import type { QueryClient } from "@tanstack/react-query";

export const queryKeys = {
  sessionBootstrap: () => ["session", "bootstrap"] as const,
  workspaces: () => ["workspaces"] as const,
  myInvitations: () => ["invitations"] as const,

  overview: (workspaceId: string) => ["overview", workspaceId] as const,
  tasks: (workspaceId: string, filters?: Record<string, unknown>) =>
    filters ? (["tasks", workspaceId, filters] as const) : (["tasks", workspaceId] as const),
  task: (workspaceId: string, taskId: string) => ["task", workspaceId, taskId] as const,
  reports: (workspaceId: string, taskId: string, limit?: number, offset?: number) =>
    limit !== undefined && offset !== undefined
      ? (["reports", workspaceId, taskId, limit, offset] as const)
      : (["reports", workspaceId, taskId] as const),
  reportComments: (workspaceId: string, reportId: string, limit?: number, offset?: number) =>
    limit !== undefined && offset !== undefined
      ? (["report-comments", workspaceId, reportId, limit, offset] as const)
      : (["report-comments", workspaceId, reportId] as const),
  reportReviews: (workspaceId: string, reportId: string) =>
    ["reviews", workspaceId, reportId] as const,
  inbox: (workspaceId: string, filters?: Record<string, unknown>) =>
    filters ? (["inbox", workspaceId, filters] as const) : (["inbox", workspaceId] as const),
  historyTasks: (workspaceId: string, filters?: Record<string, unknown>) =>
    filters ? (["history", "tasks", workspaceId, filters] as const) : (["history", "tasks", workspaceId] as const),
  historyTask: (workspaceId: string, taskId: string) =>
    ["history", "task", workspaceId, taskId] as const,
  historyReports: (workspaceId: string, taskId: string, limit?: number, offset?: number) =>
    limit !== undefined && offset !== undefined
      ? (["history", "reports", workspaceId, taskId, limit, offset] as const)
      : (["history", "reports", workspaceId, taskId] as const),
  activity: (workspaceId: string, filters?: Record<string, unknown>) =>
    filters ? (["activity", workspaceId, filters] as const) : (["activity", workspaceId] as const),
  agentTokens: (workspaceId: string) => ["agent-tokens", workspaceId] as const,
  members: (workspaceId: string) => ["members", workspaceId] as const,
  workspaceInvitations: (workspaceId: string) => ["workspace-invitations", workspaceId] as const,
};

export async function invalidateTaskMutations(
  client: QueryClient,
  workspaceId: string,
  taskId?: string,
) {
  await Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.tasks(workspaceId) }),
    client.invalidateQueries({ queryKey: queryKeys.overview(workspaceId) }),
    client.invalidateQueries({ queryKey: queryKeys.activity(workspaceId) }),
    client.invalidateQueries({ queryKey: queryKeys.inbox(workspaceId) }),
    ...(taskId ? [client.invalidateQueries({ queryKey: queryKeys.task(workspaceId, taskId) })] : []),
  ]);
}

export async function invalidateReportMutations(
  client: QueryClient,
  workspaceId: string,
  taskId: string,
) {
  await Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.reports(workspaceId, taskId) }),
    client.invalidateQueries({ queryKey: queryKeys.activity(workspaceId) }),
    client.invalidateQueries({ queryKey: queryKeys.overview(workspaceId) }),
    client.invalidateQueries({ queryKey: queryKeys.inbox(workspaceId) }),
  ]);
}

export async function invalidateReviewMutations(
  client: QueryClient,
  workspaceId: string,
  reportId: string,
  taskId?: string,
) {
  await Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.reportReviews(workspaceId, reportId) }),
    client.invalidateQueries({ queryKey: queryKeys.inbox(workspaceId) }),
    client.invalidateQueries({ queryKey: queryKeys.overview(workspaceId) }),
    ...(taskId ? [client.invalidateQueries({ queryKey: queryKeys.reports(workspaceId, taskId) })] : []),
  ]);
}

export async function invalidateHistoryMutations(
  client: QueryClient,
  workspaceId: string,
  taskId?: string,
) {
  await Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.historyTasks(workspaceId) }),
    client.invalidateQueries({ queryKey: queryKeys.activity(workspaceId) }),
    client.invalidateQueries({ queryKey: queryKeys.overview(workspaceId) }),
    client.invalidateQueries({ queryKey: queryKeys.tasks(workspaceId) }),
    client.invalidateQueries({ queryKey: queryKeys.inbox(workspaceId) }),
    ...(taskId
      ? [
          client.invalidateQueries({ queryKey: queryKeys.historyTask(workspaceId, taskId) }),
          client.invalidateQueries({ queryKey: queryKeys.historyReports(workspaceId, taskId) }),
          client.invalidateQueries({ queryKey: queryKeys.reports(workspaceId, taskId) }),
          client.invalidateQueries({ queryKey: queryKeys.task(workspaceId, taskId) }),
        ]
      : []),
  ]);
}
