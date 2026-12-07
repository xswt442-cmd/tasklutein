import type { TaskStatus } from "../api/types";
import { statusLabels } from "../lib/format";

const STATUS_CLASS: Record<TaskStatus, string> = {
  todo: "status-badge-todo",
  in_progress: "status-badge-progress",
  done: "status-badge-done",
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_CLASS[status]}`}
    >
      {statusLabels[status]}
    </span>
  );
}
