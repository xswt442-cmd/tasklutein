import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Inbox as InboxIcon } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router";
import { api } from "../api/client";
import { queryKeys } from "../api/queryKeys";
import type { Inbox } from "../api/types";
import { ApiFeedback } from "../components/ApiFeedback";
import { Pagination } from "../components/Pagination";
import { SourceBadge } from "../components/SourceBadge";
import { StatusBadge } from "../components/StatusBadge";
import { useUrlPagination } from "../hooks/usePagination";
import { formatActorName, formatDateTime } from "../lib/format";
import { useWorkspace } from "../workspace";

type InboxKind = "all" | "tasks" | "reports";

export function InboxPage() {
  const { workspace } = useWorkspace();
  const { searchParams, offset, updateParams, setOffset } = useUrlPagination({
    offsetKey: "offset",
    defaultLimit: 25,
  });

  const maxInboxOffset = 1000;
  const effectiveOffset = Math.min(offset, maxInboxOffset);
  const rawKind = searchParams.get("kind");
  const kind: InboxKind =
    rawKind === "tasks" || rawKind === "reports" ? rawKind : "all";
  const includeDone = searchParams.get("include_done") === "true";

  useEffect(() => {
    if (offset > maxInboxOffset) {
      setOffset(maxInboxOffset);
    }
  }, [offset, setOffset]);

  const inbox = useQuery({
    queryKey: queryKeys.inbox(workspace.id, { kind, includeDone, limit: 25, offset: effectiveOffset }),
    queryFn: () => {
      const params = new URLSearchParams({
        limit: "25",
        offset: String(effectiveOffset),
        kind,
      });
      if (includeDone) params.set("include_done", "true");
      return api<Inbox>(`/inbox?${params.toString()}`);
    },
  });

  const data = inbox.data;
  const browsableTotal = data ? Math.min(data.total, maxInboxOffset + data.limit) : undefined;
  const hasTruncatedTotal = Boolean(data && data.total > maxInboxOffset + data.limit);

  useUrlPagination({
    offsetKey: "offset",
    defaultLimit: 25,
    total: browsableTotal,
    actualLimit: inbox.data?.limit,
    enabled: true,
  });

  return (
    <div className="space-y-5">
      <header>
        <h2 className="page-title">待我处理</h2>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
          当前工作区分配给你的任务，以及等待你评审的最新汇报。
        </p>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="待处理视图筛选" className="flex flex-wrap gap-2">
          {(
            [
              ["all", "全部"],
              ["tasks", "仅看任务"],
              ["reports", "仅看汇报"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={kind === value}
              className={kind === value ? "primary-btn" : "secondary-btn"}
              onClick={() => updateParams({ kind: value === "all" ? null : value, offset: null })}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={includeDone}
            onChange={(event) =>
              updateParams({
                include_done: event.target.checked ? "true" : null,
                offset: null,
              })
            }
          />
          包含已完成任务
        </label>
      </div>

      {data && data.pending_invitations_count > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-4 py-3 text-sm">
          <span>你有 {data.pending_invitations_count} 条待处理的团队邀请。</span>
          <Link className="quiet-link" to="/team">
            前往处理 <ArrowRight size={14} />
          </Link>
        </div>
      )}

      {inbox.isError && <ApiFeedback error={inbox.error} onRetry={() => void inbox.refetch()} />}
      {inbox.isPending && (
        <section className="card py-10 text-center text-sm text-[var(--text-muted)]">
          正在加载待处理事项…
        </section>
      )}

      {data && (
        <>
          {kind !== "reports" && (
            <section className="card">
              <h3 className="text-lg font-semibold">
                分配给我的任务{" "}
                <span className="num-tabular text-sm font-normal text-[var(--text-muted)]">
                  {data.tasks_total}
                </span>
              </h3>
              {data.tasks.length === 0 && (
                <div className="flex flex-col items-center gap-2 py-6 text-center">
                  <span className="metric-icon">
                    <InboxIcon size={18} aria-hidden="true" />
                  </span>
                  <p className="text-sm text-[var(--text-muted)]">这一页没有分配给你的任务。</p>
                </div>
              )}
              <div className="divide-y divide-[var(--border-subtle)]">
                {data.tasks.map((task) => (
                  <Link
                    key={task.id}
                    to={`/tasks/${task.id}`}
                    className="task-list-row"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-[var(--text-primary)]">
                        {task.title}
                      </span>
                      <span className="block truncate text-xs text-[var(--text-muted)]">
                        {task.description || "暂无说明"}
                      </span>
                    </span>
                    <StatusBadge status={task.status} />
                    <ArrowRight size={16} className="shrink-0 text-[var(--text-muted)]" />
                  </Link>
                ))}
              </div>
            </section>
          )}

          {kind !== "tasks" && (
            <section className="card">
              <h3 className="text-lg font-semibold">
                待我评审的汇报{" "}
                <span className="num-tabular text-sm font-normal text-[var(--text-muted)]">
                  {data.reports_total}
                </span>
              </h3>
              {data.reports.length === 0 && (
                <div className="flex flex-col items-center gap-2 py-6 text-center">
                  <span className="metric-icon">
                    <InboxIcon size={18} aria-hidden="true" />
                  </span>
                  <p className="text-sm text-[var(--text-muted)]">这一页没有等待评审的汇报。</p>
                </div>
              )}
              <div className="divide-y divide-[var(--border-subtle)]">
                {data.reports.map(({ report, task_id, task_title }) => (
                  <Link
                    key={report.id}
                    to={`/tasks/${task_id}?report=${report.id}`}
                    className="block rounded-lg py-4 transition-[background-color] duration-150 hover:bg-[var(--bg-subtle)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--text-primary)]">
                        {task_title}
                      </span>
                      <span className="num-tabular flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-muted)]">
                        <span>{formatActorName(report.actor_name, report.source, "成员")}</span>
                        <SourceBadge source={report.source} />
                        <span>· {formatDateTime(report.created_at)}</span>
                      </span>
                    </div>
                    <p className="prose-width mt-2 line-clamp-3 whitespace-pre-wrap text-sm text-[var(--text-secondary)]">
                      {report.content}
                    </p>
                    <span className="quiet-link mt-1.5">
                      查看并评审 <ArrowRight size={14} />
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {(data.total > data.limit || effectiveOffset > 0) && (
            <>
              <Pagination
                offset={effectiveOffset}
                limit={data.limit}
                total={browsableTotal ?? data.total}
                maxOffset={maxInboxOffset}
                fetching={inbox.isFetching}
                onOffsetChange={(nextOffset) => setOffset(Math.min(nextOffset, maxInboxOffset))}
                prevLabel="上一页待处理事项"
                nextLabel="下一页待处理事项"
              />
              {hasTruncatedTotal && (
                <p className="mt-2 text-xs text-[var(--text-muted)]">
                  待处理列表最多浏览前 {maxInboxOffset + data.limit} 条，请使用上方筛选缩小范围。
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
