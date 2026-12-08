import { ArrowLeft, ArrowRight } from "lucide-react";

export function Pagination({
  offset,
  limit,
  total,
  maxOffset,
  fetching = false,
  onOffsetChange,
  onLimitChange,
  prevLabel = "上一页",
  nextLabel = "下一页",
  totalUnit = "项",
}: {
  offset: number;
  limit: number;
  total: number;
  maxOffset?: number;
  fetching?: boolean;
  onOffsetChange: (nextOffset: number) => void;
  onLimitChange?: (nextLimit: number) => void;
  prevLabel?: string;
  nextLabel?: string;
  totalUnit?: string;
}) {
  if (total === 0 && offset === 0 && !onLimitChange) return null;

  const pageNumber = Math.floor(offset / limit) + 1;
  const pageCount = Math.max(1, Math.ceil(total / limit));
  const rawNextOffset = offset + limit;
  const nextOffset = maxOffset === undefined ? rawNextOffset : Math.min(rawNextOffset, maxOffset);
  const canGoNext =
    !fetching &&
    rawNextOffset < total &&
    (maxOffset === undefined || (offset < maxOffset && nextOffset > offset));

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4">
      {onLimitChange ? (
        <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
          每页
          <select
            aria-label="每页条数"
            className="input w-auto py-1.5"
            value={limit}
            onChange={(event) => onLimitChange(Number(event.target.value))}
          >
            {[25, 50, 100].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span className="num-tabular text-xs text-[var(--text-muted)]">
          共 {total} {totalUnit}
        </span>
      )}
      <div className="flex items-center gap-2 text-sm">
        <span className="num-tabular mr-1 text-xs text-[var(--text-muted)]">
          第 {pageNumber} / {pageCount} 页
        </span>
        <button
          type="button"
          aria-label={prevLabel}
          className="icon-btn"
          disabled={offset === 0 || fetching}
          onClick={() => onOffsetChange(Math.max(0, offset - limit))}
        >
          <ArrowLeft size={16} />
        </button>
        <button
          type="button"
          aria-label={nextLabel}
          className="icon-btn"
          disabled={!canGoNext}
          onClick={() => onOffsetChange(nextOffset)}
        >
          <ArrowRight size={16} />
        </button>
      </div>
    </div>
  );
}
