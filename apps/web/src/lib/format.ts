import type { Activity, ActivityEventType, ReviewVerdict, TaskStatus } from "../api/types";

export const statusLabels: Record<TaskStatus, string> = {
  todo: "待处理",
  in_progress: "进行中",
  done: "已完成",
};

export const eventLabels: Record<ActivityEventType, string> = {
  "task.created": "创建任务",
  "task.updated": "更新任务",
  "task.status_changed": "更改任务状态",
  "task.deleted": "归档任务",
  "report.created": "新增工作汇报",
};

export const fieldLabels: Record<string, string> = {
  title: "标题",
  description: "说明",
  status: "状态",
  assignee_user_id: "负责人",
};

export const verdictLabels: Record<ReviewVerdict, string> = {
  approved: "已通过",
  needs_work: "需要修改",
};

export const invitationStatusLabels: Record<"pending" | "accepted" | "declined", string> = {
  pending: "待接受",
  accepted: "已接受",
  declined: "已拒绝",
};

export function formatDateTime(
  value: string,
  options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  },
): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "未知时间";
  return date.toLocaleString("zh-CN", options);
}

export function formatShortDateTime(value: string): string {
  return formatDateTime(value, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "未知日期";
  return date.toLocaleDateString("zh-CN");
}

export function formatActorName(
  actorName: string | null | undefined,
  source: "user" | "agent",
  fallbackUserLabel = "用户",
): string {
  return actorName || (source === "agent" ? "Agent" : fallbackUserLabel);
}

export function formatActivitySummary(activity: Activity): string {
  const summary = activity.summary;
  if (summary.restored === true) return "从归档恢复了任务";
  const fields = Array.isArray(summary.changed_fields)
    ? summary.changed_fields
        .filter((field): field is string => typeof field === "string")
        .map((field) => fieldLabels[field] ?? field)
    : [];
  if (typeof summary.status_before === "string" && typeof summary.status_after === "string") {
    return `状态：${statusLabels[summary.status_before as TaskStatus] ?? summary.status_before} → ${
      statusLabels[summary.status_after as TaskStatus] ?? summary.status_after
    }`;
  }
  if (fields.length > 0) return `修改了${fields.join("、")}`;
  if (activity.event_type === "report.created") return "记录了一条工作汇报";
  if (activity.event_type === "task.deleted") {
    return `归档时状态：${statusLabels[String(summary.status) as TaskStatus] ?? String(summary.status ?? "未知")}`;
  }
  return "记录了任务变更";
}

export function toDateTimeLocal(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function nowDateTimeLocal(offsetDays = 0): string {
  const date = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
