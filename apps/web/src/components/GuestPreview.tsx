import { ListTodo } from "lucide-react";
import { ApiFeedback } from "./ApiFeedback";
import { NAV_ITEMS } from "./AppShell";

export function BootstrapErrorView({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f5f7f0] p-6 text-[#18382a]">
      <div className="w-full max-w-md space-y-4">
        <div className="flex items-center gap-3">
          <img src="/mark.svg" width="38" height="38" alt="" />
          <div>
            <p className="font-bold tracking-tight">Tasklutein</p>
            <p className="text-xs text-[#657369]">任务与工作汇报</p>
          </div>
        </div>
        <div className="card space-y-3">
          <h1 className="text-base font-semibold">无法连接到工作区</h1>
          <ApiFeedback error={error} onRetry={onRetry} />
        </div>
      </div>
    </main>
  );
}

export function GuestPreview() {
  return (
    <div className="min-h-screen bg-[#f5f7f0] text-[#18382a]">
      <header className="sticky top-0 z-10 border-b border-[#e2e8dd] bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <img src="/mark.svg" width="38" height="38" alt="" />
            <div>
              <p className="font-bold tracking-tight">Tasklutein</p>
              <p className="text-xs text-[#657369]">任务与工作汇报</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-[#53675a]">游客模式</span>
            <a className="primary-btn" href="/api/session/login">
              登录
            </a>
          </div>
          <nav aria-label="主导航预览" className="flex w-full gap-2 overflow-x-auto pb-0.5 lg:hidden">
            {NAV_ITEMS.map(({ label }) => (
              <span key={label} className="guest-nav-item">
                {label}
              </span>
            ))}
          </nav>
        </div>
      </header>
      <div className="mx-auto grid max-w-[1440px] gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:px-8 lg:py-8">
        <aside className="hidden lg:block">
          <div className="sticky top-28 rounded-2xl border border-[#e2e8dd] bg-white p-3">
            <p className="px-3 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#768279]">
              工作区
            </p>
            <nav aria-label="侧边导航预览" className="space-y-1">
              {NAV_ITEMS.map(({ label }) => (
                <span key={label} className="guest-nav-item">
                  {label}
                </span>
              ))}
            </nav>
            <div className="mt-5 border-t border-[#edf1ea] px-3 pt-4 text-xs leading-5 text-[#718076]">
              <span className="block font-medium text-[#53675a]">私人工作区</span>
              登录后查看
            </div>
          </div>
        </aside>
        <main className="min-w-0 space-y-6">
          <section className="card flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="eyebrow">工作台预览</p>
              <h1 className="page-title">任务与工作汇报</h1>
              <p className="mt-2 text-sm text-[#56655a]">登录后查看你的任务、统计和近期活动。</p>
            </div>
            <a className="primary-btn" href="/api/session/login">
              登录以进入工作区
            </a>
          </section>
          <section aria-label="任务统计预览" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {["当前任务总数", "待处理", "进行中", "已完成"].map((label) => (
              <div className="metric-card" key={label}>
                <span className="metric-icon">
                  <ListTodo size={18} />
                </span>
                <p className="metric-label">{label}</p>
                <p className="metric-value">—</p>
              </div>
            ))}
          </section>
          <section className="card">
            <p className="eyebrow">最近更新</p>
            <h2 className="mt-1 text-lg font-semibold">任务</h2>
            <p className="py-8 text-center text-sm text-[#647268]">登录后查看工作区任务。</p>
          </section>
          <section className="card">
            <p className="eyebrow">工作区动态</p>
            <h2 className="mt-1 text-lg font-semibold">最近活动</h2>
            <p className="py-6 text-center text-sm text-[#647268]">登录后查看工作区动态。</p>
          </section>
          <footer className="py-4 text-center text-xs text-[#718076]">
            Tasklutein · People and agents working together
          </footer>
        </main>
      </div>
    </div>
  );
}
