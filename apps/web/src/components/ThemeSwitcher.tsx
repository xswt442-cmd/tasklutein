import { Check } from "lucide-react";
import { THEMES, useTheme } from "../lib/theme";

export function ThemeQuickSwitcher({ compact = false }: { compact?: boolean }) {
  const { theme, setTheme } = useTheme();

  return (
    <div
      role="group"
      aria-label="快捷切换主题"
      className={compact ? "flex items-center gap-1.5" : "flex items-center justify-between gap-2"}
    >
      {!compact && <span className="text-xs text-[var(--text-muted)]">配色</span>}
      <div className="flex items-center gap-1.5">
        {THEMES.map((item) => {
          const active = theme === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-label={`切换到${item.name}主题`}
              aria-pressed={active}
              title={`${item.name} · ${item.subtitle}`}
              onClick={() => setTheme(item.id)}
              className={`relative flex h-6 w-6 items-center justify-center rounded-full border transition-[transform,border-color,box-shadow] duration-150 ${
                active
                  ? "scale-105 border-[var(--text-primary)] ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-surface)]"
                  : "border-[var(--border-strong)] hover:scale-105"
              }`}
              style={{
                background: `linear-gradient(135deg, ${item.swatches[0]} 50%, ${item.swatches[2]} 50%)`,
              }}
            >
              <span className="sr-only">{item.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ThemeCardPicker() {
  const { theme, setTheme } = useTheme();

  return (
    <div role="group" aria-label="外观配色选择" className="grid gap-3 sm:grid-cols-2">
      {THEMES.map((item) => {
        const active = theme === item.id;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            onClick={() => setTheme(item.id)}
            className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition-[background-color,border-color] duration-150 ${
              active
                ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                : "border-[var(--border)] bg-[var(--bg-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[var(--text-primary)]">{item.name}</span>
                {item.isDark && (
                  <span className="rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    暗色
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-[var(--text-muted)]">{item.subtitle}</p>
              <div className="mt-2.5 flex items-center gap-1.5" aria-hidden="true">
                {item.swatches.map((hex, idx) => (
                  <span
                    key={`${item.id}-${idx}`}
                    className="h-4 w-6 rounded border border-black/15"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>
            <span
              aria-hidden="true"
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                active
                  ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-text)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)]"
              }`}
            >
              {active && <Check size={12} strokeWidth={2.5} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
