export type TaskStatus = "todo" | "in_progress" | "done";
export type TaskSort = "updated_desc" | "created_desc";
export type ReviewVerdict = "approved" | "needs_work";

export type Task = {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  version: number;
  assignee_user_id: string | null;
  assignee_name: string | null;
  created_at: string;
  updated_at: string;
};

export type ArchivedTask = Task & { archived_at: string };

export type Report = {
  id: string;
  task_id: string;
  content: string;
  source: "user" | "agent";
  actor_name: string | null;
  comment_count: number;
  review_count: number;
  latest_verdict: ReviewVerdict | null;
  created_at: string;
};

export type Page<T> = {
  items: T[];
  total: number;
  limit: number;
  offset: number;
};

export type TaskPage = Omit<Page<Task>, "items"> & { tasks: Task[] };
export type ReportPage = Omit<Page<Report>, "items"> & { reports: Report[] };

export type ReportComment = {
  id: string;
  report_id: string;
  content: string;
  source: "user" | "agent";
  actor_name: string | null;
  can_delete: boolean;
  created_at: string;
};

export type ReportCommentPage = Omit<Page<ReportComment>, "items"> & { comments: ReportComment[] };

export type ActivityEventType =
  | "task.created"
  | "task.updated"
  | "task.status_changed"
  | "task.deleted"
  | "report.created";

export type ActivitySource = "user" | "agent";

export type Activity = {
  id: string;
  task_id: string;
  task_title: string;
  task_is_archived?: boolean;
  event_type: ActivityEventType;
  actor_type: ActivitySource;
  actor_name: string | null;
  request_id: string;
  summary: Record<string, unknown>;
  occurred_at: string;
};

export type ArchivedTaskPage = Omit<Page<ArchivedTask>, "items"> & { tasks: ArchivedTask[] };
export type ActivityPage = Omit<Page<Activity>, "items"> & { activities: Activity[] };

export type Overview = {
  total: number;
  by_status: Record<TaskStatus, number>;
  assigned_to_me_count: number;
  pending_reviews_count: number;
  archived_count: number;
  generated_at: string;
  recent_activities: Activity[];
};

export type User = { id: string; email: string; created_at: string };

export type Workspace = {
  id: string;
  name: string;
  kind: "personal" | "team";
  role: "owner" | "member";
};

export type WorkspaceList = { workspaces: Workspace[]; current_workspace_id: string };

export type WorkspaceMember = {
  user_id: string;
  email: string;
  role: "owner" | "member";
  joined_at: string;
};

export type WorkspaceInvitation = {
  id: string;
  workspace_id: string;
  workspace_name: string;
  invitee_user_id: string;
  invitee_email: string;
  invited_by_email: string;
  status: "pending" | "accepted" | "declined";
  created_at: string;
  responded_at: string | null;
};

export type ReportReview = {
  id: string;
  report_id: string;
  reviewer_user_id: string;
  reviewer_email: string;
  score: number;
  verdict: ReviewVerdict;
  note: string | null;
  is_self_review: boolean;
  created_at: string;
  updated_at: string;
};

export type ReviewList = { reviews: ReportReview[]; my_review: ReportReview | null };

export type InboxReport = { report: Report; task_title: string; task_id: string };

export type Inbox = {
  tasks: Task[];
  reports: InboxReport[];
  total: number;
  tasks_total: number;
  reports_total: number;
  pending_invitations_count: number;
  limit: number;
  offset: number;
};

export type Session = {
  user: User;
  workspace: {
    id: string;
    name: string;
    kind: "personal" | "team";
    role: "owner" | "member";
    created_at: string;
  };
};

export type AgentToken = {
  id: string;
  name: string;
  prefix: string;
  created_by_user_id: string;
  created_by_email: string | null;
  is_expired: boolean;
  created_at: string;
  expires_at: string | null;
  revoked_at?: string | null;
};
