import { Bot } from "lucide-react";
import type { ActivitySource } from "../api/types";

export function SourceBadge({ source }: { source: ActivitySource }) {
  if (source !== "agent") return null;
  return (
    <span className="badge-agent inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium">
      <Bot size={11} aria-hidden="true" />
      Agent
    </span>
  );
}

export function SelfReviewBadge() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-full border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
      自评
    </span>
  );
}
