import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api } from "../api/client";
import { queryKeys } from "../api/queryKeys";
import type { AgentToken, Session } from "../api/types";
import { ApiFeedback } from "../components/ApiFeedback";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ThemeCardPicker } from "../components/ThemeSwitcher";
import { copyToClipboard, formatDateTime, nowDateTimeLocal, toDateTimeLocal } from "../lib/format";
import { useWorkspace } from "../workspace";

export function SettingsPage({ session }: { session: Session }) {
  const { workspace } = useWorkspace();
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmCloseSecretOpen, setConfirmCloseSecretOpen] = useState(false);

  useEffect(() => {
    setCreatedSecret(null);
    setCopied(false);
    setConfirmCloseSecretOpen(false);
    return () => setCreatedSecret(null);
  }, [workspace.id]);

  const tokens = useQuery({
    queryKey: queryKeys.agentTokens(workspace.id),
    queryFn: () => api<{ tokens: AgentToken[] }>("/agent-tokens"),
  });

  const createToken = useMutation({
    mutationFn: async () => {
      const result = await api<{ token: AgentToken; secret: string }>("/agent-tokens", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
        }),
      });
      setCreatedSecret(result.secret);
      setCopied(false);
      return { token: result.token };
    },
    onSuccess: async () => {
      setName("");
      setExpiresAt("");
      await client.invalidateQueries({ queryKey: queryKeys.agentTokens(workspace.id) });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || createToken.isPending) return;
    createToken.mutate();
  }

  async function copySecret() {
    if (!createdSecret) return;
    if (await copyToClipboard(createdSecret)) {
      setCopied(true);
    }
  }

  return (
    <div className="space-y-6">
      <header>
        <h2 className="page-title">设置</h2>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
          查看账户信息、调整界面配色并管理连接 Agent 的密钥。
        </p>
      </header>

      <section className="card">
        <h3 className="text-lg font-semibold">账户</h3>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium text-[var(--text-muted)]">已验证邮箱</dt>
            <dd className="mt-1 break-all text-sm">{session.user.email}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-[var(--text-muted)]">当前工作区</dt>
            <dd className="mt-1 text-sm">
              {workspace.name} · {workspace.kind === "team" ? "团队" : "个人"}（
              {workspace.role === "owner" ? "所有者" : "成员"}）
            </dd>
          </div>
        </dl>
      </section>

      <section className="card space-y-3">
        <div>
          <h3 className="text-lg font-semibold">外观配色</h3>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            选择工作台主题配色，切换后即时生效并保存在本地浏览器中。
          </p>
        </div>
        <ThemeCardPicker />
      </section>

      <section className="card space-y-5">
        <div>
          <h3 className="text-lg font-semibold">Agent 密钥</h3>
          <p className="prose-width mt-1 text-sm text-[var(--text-muted)]">
            可编辑名称和到期时间，或永久删除密钥。列表只显示 <code>tlu_</code> 及紧随其后的 3
            个字符；删除后密钥立即失效并从数据库移除，已有汇报、评论和活动保留但不再关联此密钥。创建后请立即保存明文；离开此页面后无法再次查看。
          </p>
        </div>

        {createdSecret && (
          <div role="status" className="alert-warning">
            <p className="font-semibold">密钥仅显示这一次</p>
            <p className="mt-1 text-[var(--warning-muted)]">将它保存到 Agent 客户端的凭据设置中。</p>
            <code className="mt-3 block overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-3 text-xs text-[var(--text-primary)]">
              {createdSecret}
            </code>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="secondary-btn" onClick={() => void copySecret()}>
                <Copy size={15} />
                {copied ? "已复制" : "复制密钥"}
              </button>
              <button
                type="button"
                className="compact-btn"
                onClick={() => setConfirmCloseSecretOpen(true)}
              >
                关闭
              </button>
            </div>
          </div>
        )}

        <form onSubmit={submit} className="grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]">
          <label className="block text-sm font-medium">
            名称
            <input
              className="input mt-1.5"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              placeholder="例如：Ligule 工作电脑"
              required
            />
          </label>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium">
              过期时间（可选）
              <input
                className="input mt-1.5"
                type="datetime-local"
                min={nowDateTimeLocal()}
                value={expiresAt}
                onChange={(event) => setExpiresAt(event.target.value)}
              />
            </label>
            <div className="flex flex-wrap gap-1 text-xs">
              {[
                [7, "7 天"],
                [30, "30 天"],
                [90, "90 天"],
              ].map(([days, label]) => (
                <button
                  key={days}
                  type="button"
                  className="compact-btn"
                  onClick={() => setExpiresAt(nowDateTimeLocal(Number(days)))}
                >
                  {label}
                </button>
              ))}
              <button type="button" className="compact-btn" onClick={() => setExpiresAt("")}>
                永不过期
              </button>
            </div>
          </div>
          <button
            className="primary-btn"
            type="submit"
            disabled={!name.trim() || createToken.isPending}
          >
            <Plus size={15} />
            {createToken.isPending ? "正在创建…" : "创建密钥"}
          </button>
        </form>
        {createToken.isError && <ApiFeedback error={createToken.error} />}

        <div className="border-t border-[var(--border-subtle)] pt-4">
          <h4 className="font-semibold">已创建的密钥</h4>
          {tokens.isPending && (
            <p role="status" className="py-5 text-sm text-[var(--text-muted)]">
              正在加载密钥…
            </p>
          )}
          {tokens.isError && (
            <div className="mt-3">
              <ApiFeedback error={tokens.error} onRetry={() => void tokens.refetch()} />
            </div>
          )}
          {tokens.data?.tokens.length === 0 && (
            <p className="py-5 text-sm text-[var(--text-muted)]">尚未创建 Agent 密钥。</p>
          )}
          {tokens.data && tokens.data.tokens.length > 0 && (
            <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
              {tokens.data.tokens.map((token) => (
                <AgentTokenRow
                  key={token.id}
                  token={token}
                  workspaceId={workspace.id}
                  showCreator={workspace.kind === "team"}
                />
              ))}
            </ul>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={confirmCloseSecretOpen}
        title="确认关闭密钥明文？"
        description="关闭后将无法再次查看此密钥明文，请确保你已复制保存。"
        confirmLabel="确认关闭"
        tone="primary"
        onCancel={() => setConfirmCloseSecretOpen(false)}
        onConfirm={() => {
          setCreatedSecret(null);
          setCopied(false);
          setConfirmCloseSecretOpen(false);
          createToken.reset();
        }}
      />
    </div>
  );
}

function AgentTokenRow({
  token,
  workspaceId,
  showCreator,
}: {
  token: AgentToken;
  workspaceId: string;
  showCreator: boolean;
}) {
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(token.name);
  const [editExpiresAt, setEditExpiresAt] = useState(toDateTimeLocal(token.expires_at));
  const [initialExpiresAt, setInitialExpiresAt] = useState(toDateTimeLocal(token.expires_at));
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const updateToken = useMutation({
    mutationFn: () => {
      const payload: { name: string; expires_at?: string | null } = {
        name: editName.trim(),
      };
      if (editExpiresAt !== initialExpiresAt) {
        payload.expires_at = editExpiresAt ? new Date(editExpiresAt).toISOString() : null;
      }
      return api<{ token: AgentToken }>(`/agent-tokens/${token.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    },
    onSuccess: async () => {
      setEditing(false);
      await client.invalidateQueries({ queryKey: queryKeys.agentTokens(workspaceId) });
    },
  });

  const deleteToken = useMutation({
    mutationFn: () => api<void>(`/agent-tokens/${token.id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setConfirmDeleteOpen(false);
      setEditing(false);
      await client.invalidateQueries({ queryKey: queryKeys.agentTokens(workspaceId) });
    },
  });

  function beginEditing() {
    const formatted = toDateTimeLocal(token.expires_at);
    setEditName(token.name);
    setEditExpiresAt(formatted);
    setInitialExpiresAt(formatted);
    setEditing(true);
    updateToken.reset();
  }

  function submitUpdate(event: FormEvent) {
    event.preventDefault();
    if (!editName.trim() || updateToken.isPending) return;
    updateToken.mutate();
  }

  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            <KeyRound size={15} />
            {token.name}
            {token.revoked_at && (
              <span className="rounded-full border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--danger)]">
                已撤销
              </span>
            )}
            {token.is_expired && (
              <span className="rounded-full border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--danger)]">
                已过期
              </span>
            )}
          </p>
          <p className="mt-1 font-mono text-xs text-[var(--text-secondary)]">{token.prefix}</p>
          <p className="num-tabular mt-1 text-xs text-[var(--text-muted)]">
            创建于 {formatDateTime(token.created_at)}{" "}
            {token.expires_at ? `· 到期于 ${formatDateTime(token.expires_at)}` : "· 永不过期"}
            {showCreator && token.created_by_email ? ` · 创建者：${token.created_by_email}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!token.revoked_at && (
            <button
              type="button"
              className="secondary-btn"
              disabled={updateToken.isPending || deleteToken.isPending}
              onClick={beginEditing}
            >
              编辑
            </button>
          )}
          <button
            type="button"
            className="danger-btn"
            disabled={deleteToken.isPending || updateToken.isPending}
            onClick={() => setConfirmDeleteOpen(true)}
          >
            <Trash2 size={15} />
            {deleteToken.isPending ? "正在删除…" : "删除"}
          </button>
        </div>
      </div>

      {editing && (
        <form
          onSubmit={submitUpdate}
          className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end"
        >
          <label className="block text-sm font-medium">
            密钥名称
            <input
              aria-label="编辑密钥名称"
              className="input mt-1.5"
              value={editName}
              onChange={(event) => setEditName(event.target.value)}
              maxLength={80}
              required
            />
          </label>
          <label className="block text-sm font-medium">
            过期时间（可选）
            <input
              aria-label="编辑密钥过期时间"
              className="input mt-1.5"
              type="datetime-local"
              min={nowDateTimeLocal()}
              value={editExpiresAt}
              onChange={(event) => setEditExpiresAt(event.target.value)}
            />
          </label>
          <button
            className="primary-btn"
            type="submit"
            disabled={!editName.trim() || updateToken.isPending}
          >
            {updateToken.isPending ? "正在保存…" : "保存"}
          </button>
          <button
            className="secondary-btn"
            type="button"
            disabled={updateToken.isPending}
            onClick={() => {
              setEditing(false);
              updateToken.reset();
            }}
          >
            取消
          </button>
          {updateToken.isError && (
            <div className="sm:col-span-4">
              <ApiFeedback error={updateToken.error} />
            </div>
          )}
        </form>
      )}

      {deleteToken.isError && <ApiFeedback error={deleteToken.error} />}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title={`永久删除“${token.name}”？`}
        description="密钥会立即失效并从数据库移除；已有汇报、评论和活动会保留，但不再关联此密钥。"
        confirmLabel="确认删除"
        loading={deleteToken.isPending}
        onCancel={() => {
          if (!deleteToken.isPending) setConfirmDeleteOpen(false);
        }}
        onConfirm={() => deleteToken.mutate()}
      />
    </li>
  );
}
