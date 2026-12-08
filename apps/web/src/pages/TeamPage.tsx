import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api } from "../api/client";
import { queryKeys } from "../api/queryKeys";
import type { Workspace, WorkspaceInvitation, WorkspaceMember } from "../api/types";
import { ApiFeedback } from "../components/ApiFeedback";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { formatDateTime, invitationStatusLabels } from "../lib/format";
import { useWorkspace } from "../workspace";

export function TeamPage() {
  const { workspace, workspaces, selectWorkspace } = useWorkspace();
  const client = useQueryClient();
  const [teamName, setTeamName] = useState("");
  const [renameDraft, setRenameDraft] = useState(workspace.name);
  const [renameNotice, setRenameNotice] = useState(false);
  const [email, setEmail] = useState("");
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  const [pendingRemoveMember, setPendingRemoveMember] = useState<WorkspaceMember | null>(null);
  const [pendingWithdrawInvitation, setPendingWithdrawInvitation] =
    useState<WorkspaceInvitation | null>(null);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);

  const isOwner = workspace.role === "owner";

  useEffect(() => {
    setRenameDraft(workspace.name);
    setRenameNotice(false);
    setInviteNotice(null);
  }, [workspace.id, workspace.name]);

  const members = useQuery({
    queryKey: queryKeys.members(workspace.id),
    queryFn: () => api<{ members: WorkspaceMember[] }>(`/workspaces/${workspace.id}/members`),
    enabled: workspace.kind === "team",
  });

  const sentInvitations = useQuery({
    queryKey: queryKeys.workspaceInvitations(workspace.id),
    queryFn: () =>
      api<{ invitations: WorkspaceInvitation[] }>(`/workspaces/${workspace.id}/invitations`),
    enabled: workspace.kind === "team" && isOwner,
  });

  const invitations = useQuery({
    queryKey: queryKeys.myInvitations(),
    queryFn: () => api<{ invitations: WorkspaceInvitation[] }>("/invitations"),
  });

  const createTeam = useMutation({
    mutationFn: () =>
      api<{ workspace: { id: string } }>("/workspaces", {
        method: "POST",
        body: JSON.stringify({ name: teamName.trim() }),
      }),
    onSuccess: async ({ workspace: created }) => {
      setTeamName("");
      await client.invalidateQueries({ queryKey: queryKeys.workspaces() });
      selectWorkspace(created.id);
    },
  });

  const renameTeam = useMutation({
    mutationFn: () =>
      api<{ workspace: Workspace }>(`/workspaces/${workspace.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: renameDraft.trim() }),
      }),
    onSuccess: async () => {
      setRenameNotice(true);
      await client.invalidateQueries({ queryKey: queryKeys.workspaces() });
    },
  });

  const invite = useMutation({
    mutationFn: () =>
      api<{ invitation: WorkspaceInvitation }>(`/workspaces/${workspace.id}/invitations`, {
        method: "POST",
        body: JSON.stringify({ email: email.trim() }),
      }),
    onSuccess: async ({ invitation }) => {
      setEmail("");
      setInviteNotice(`已向 ${invitation.invitee_email} 发送邀请`);
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.myInvitations() }),
        client.invalidateQueries({ queryKey: queryKeys.workspaceInvitations(workspace.id) }),
        client.invalidateQueries({ queryKey: queryKeys.members(workspace.id) }),
      ]);
    },
  });

  const withdrawInvitation = useMutation({
    mutationFn: (invitationId: string) =>
      api<void>(`/workspaces/${workspace.id}/invitations/${invitationId}`, {
        method: "DELETE",
      }),
    onSuccess: async () => {
      setPendingWithdrawInvitation(null);
      await client.invalidateQueries({ queryKey: queryKeys.workspaceInvitations(workspace.id) });
    },
  });

  const removeMember = useMutation({
    mutationFn: (userId: string) =>
      api<void>(`/workspaces/${workspace.id}/members/${userId}`, { method: "DELETE" }),
    onSuccess: async () => {
      setPendingRemoveMember(null);
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.members(workspace.id) }),
        client.invalidateQueries({ queryKey: queryKeys.tasks(workspace.id) }),
        client.invalidateQueries({ queryKey: queryKeys.activity(workspace.id) }),
        client.invalidateQueries({ queryKey: queryKeys.inbox(workspace.id) }),
        client.invalidateQueries({ queryKey: queryKeys.overview(workspace.id) }),
        client.invalidateQueries({ queryKey: queryKeys.agentTokens(workspace.id) }),
      ]);
    },
  });

  const leaveTeam = useMutation({
    mutationFn: () => api<void>(`/workspaces/${workspace.id}/leave`, { method: "POST" }),
    onSuccess: async () => {
      setConfirmLeaveOpen(false);
      const personal = workspaces.find((item) => item.kind === "personal");
      if (personal) selectWorkspace(personal.id);
      await client.invalidateQueries({ queryKey: queryKeys.workspaces() });
    },
  });

  const respond = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "accept" | "decline" }) =>
      api(`/invitations/${id}/${action}`, { method: "POST" }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.myInvitations() }),
        client.invalidateQueries({ queryKey: queryKeys.workspaces() }),
        client.invalidateQueries({ queryKey: queryKeys.inbox(workspace.id) }),
      ]);
    },
  });

  function submitTeam(event: FormEvent) {
    event.preventDefault();
    if (teamName.trim() && !createTeam.isPending) createTeam.mutate();
  }

  function submitRename(event: FormEvent) {
    event.preventDefault();
    if (renameDraft.trim() && renameDraft.trim() !== workspace.name && !renameTeam.isPending) {
      renameTeam.mutate();
    }
  }

  function submitInvite(event: FormEvent) {
    event.preventDefault();
    if (email.trim() && !invite.isPending) invite.mutate();
  }

  const pending = invitations.data?.invitations.filter((item) => item.status === "pending") ?? [];

  return (
    <div className="space-y-5">
      <header>
        <h2 className="page-title">工作区与团队</h2>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
          切换工作区、管理成员并处理团队邀请。
        </p>
      </header>

      <section className="card">
        <h3 className="text-lg font-semibold">你的工作区</h3>
        <div className="mt-3 divide-y divide-[var(--border-subtle)]">
          {workspaces.map((item) => (
            <div key={item.id} className="flex items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium">{item.name}</p>
                <p className="text-xs text-[var(--text-muted)]">
                  {item.kind === "team" ? "团队" : "个人"} ·{" "}
                  {item.role === "owner" ? "所有者" : "成员"}
                </p>
              </div>
              <button
                type="button"
                className={workspace.id === item.id ? "secondary-btn" : "quiet-link"}
                disabled={workspace.id === item.id}
                onClick={() => selectWorkspace(item.id)}
              >
                {workspace.id === item.id ? "当前工作区" : "切换"}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <h3 className="text-lg font-semibold">创建团队</h3>
        <form onSubmit={submitTeam} className="mt-3 flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor="team-name">
            团队名称
          </label>
          <input
            id="team-name"
            className="input"
            maxLength={120}
            placeholder="团队名称"
            value={teamName}
            onChange={(event) => setTeamName(event.target.value)}
          />
          <button
            className="primary-btn shrink-0"
            disabled={!teamName.trim() || createTeam.isPending}
            type="submit"
          >
            创建团队
          </button>
        </form>
        {createTeam.isError && <div className="mt-3"><ApiFeedback error={createTeam.error} /></div>}
      </section>

      <section className="card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold">{workspace.name} 成员</h3>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {workspace.kind === "team"
                ? isOwner
                  ? "团队所有者可邀请已注册用户、撤回邀请、重命名团队并移除成员。"
                  : "你可以查看团队成员，或随时退出此团队。"
                : "私人工作区没有其他成员。创建团队后即可邀请协作者。"}
            </p>
          </div>
          {workspace.kind === "team" && !isOwner && (
            <button
              type="button"
              className="danger-btn"
              disabled={leaveTeam.isPending}
              onClick={() => setConfirmLeaveOpen(true)}
            >
              退出团队
            </button>
          )}
        </div>

        {workspace.kind === "team" && isOwner && (
          <form onSubmit={submitRename} className="mt-4 flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-4 sm:flex-row">
            <label className="sr-only" htmlFor="rename-team-input">
              重命名当前团队
            </label>
            <input
              id="rename-team-input"
              aria-label="重命名当前团队"
              className="input"
              maxLength={120}
              value={renameDraft}
              onChange={(event) => setRenameDraft(event.target.value)}
            />
            <button
              type="submit"
              className="secondary-btn shrink-0"
              disabled={
                !renameDraft.trim() ||
                renameDraft.trim() === workspace.name ||
                renameTeam.isPending
              }
            >
              {renameTeam.isPending ? "正在保存…" : "保存名称"}
            </button>
          </form>
        )}
        {renameTeam.isError && <div className="mt-3"><ApiFeedback error={renameTeam.error} /></div>}
        {renameNotice && (
          <p role="status" className="mt-2 text-xs font-medium text-[var(--success-text)]">
            团队名称已更新
          </p>
        )}

        {workspace.kind === "team" && (
          <>
            {members.isError && (
              <div className="mt-3">
                <ApiFeedback error={members.error} onRetry={() => void members.refetch()} />
              </div>
            )}
            {members.isPending && <p className="py-4 text-sm text-[var(--text-muted)]">正在加载成员…</p>}
            {members.data && (
              <div className="mt-3 divide-y divide-[var(--border-subtle)]">
                {members.data.members.map((member) => (
                  <div key={member.user_id} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <p className="text-sm font-medium">{member.email}</p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {member.role === "owner" ? "所有者" : "成员"}
                      </p>
                    </div>
                    {isOwner && member.role !== "owner" && (
                      <button
                        type="button"
                        className="danger-btn"
                        disabled={removeMember.isPending}
                        onClick={() => setPendingRemoveMember(member)}
                      >
                        移除
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {workspace.kind === "team" && isOwner && (
          <form
            onSubmit={submitInvite}
            className="mt-4 flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-4 sm:flex-row"
          >
            <label className="sr-only" htmlFor="invite-email">
              受邀用户邮箱
            </label>
            <input
              id="invite-email"
              className="input"
              type="email"
              maxLength={320}
              placeholder="已注册用户的邮箱"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <button
              className="primary-btn shrink-0"
              type="submit"
              disabled={!email.trim() || invite.isPending}
            >
              发送邀请
            </button>
          </form>
        )}
        {inviteNotice && (
          <p role="status" className="mt-2 text-xs font-medium text-[var(--success-text)]">
            {inviteNotice}
          </p>
        )}
        {invite.isError && <div className="mt-3"><ApiFeedback error={invite.error} /></div>}
        {removeMember.isError && <div className="mt-3"><ApiFeedback error={removeMember.error} /></div>}
        {leaveTeam.isError && <div className="mt-3"><ApiFeedback error={leaveTeam.error} /></div>}

        {workspace.kind === "team" && isOwner && (
          <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
            <h4 className="text-sm font-semibold">已发出的邀请</h4>
            {sentInvitations.isError && (
              <div className="mt-2">
                <ApiFeedback
                  error={sentInvitations.error}
                  onRetry={() => void sentInvitations.refetch()}
                />
              </div>
            )}
            {sentInvitations.isPending && (
              <p className="py-3 text-xs text-[var(--text-muted)]">正在加载邀请记录…</p>
            )}
            {sentInvitations.data?.invitations.length === 0 && (
              <p className="py-3 text-xs text-[var(--text-muted)]">尚未发出邀请。</p>
            )}
            {sentInvitations.data && sentInvitations.data.invitations.length > 0 && (
              <div className="mt-2 divide-y divide-[var(--border-subtle)]">
                {sentInvitations.data.invitations.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                  >
                    <div>
                      <p className="text-sm font-medium">{item.invitee_email}</p>
                      <p className="num-tabular text-xs text-[var(--text-muted)]">
                        {invitationStatusLabels[item.status]} · {formatDateTime(item.created_at)}
                      </p>
                    </div>
                    {item.status === "pending" && (
                      <button
                        type="button"
                        className="secondary-btn"
                        disabled={withdrawInvitation.isPending}
                        onClick={() => setPendingWithdrawInvitation(item)}
                      >
                        撤回
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {withdrawInvitation.isError && (
              <div className="mt-2">
                <ApiFeedback error={withdrawInvitation.error} />
              </div>
            )}
          </div>
        )}
      </section>

      <section className="card">
        <h3 className="text-lg font-semibold">待处理邀请</h3>
        {invitations.isError && (
          <div className="mt-2">
            <ApiFeedback error={invitations.error} onRetry={() => void invitations.refetch()} />
          </div>
        )}
        {invitations.isPending && <p className="py-4 text-sm text-[var(--text-muted)]">正在加载邀请…</p>}
        {pending.length === 0 && !invitations.isPending && (
          <p className="py-4 text-sm text-[var(--text-muted)]">没有待处理邀请。</p>
        )}
        {pending.map((item) => (
          <div
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] py-3"
          >
            <div>
              <p className="font-medium">{item.workspace_name}</p>
              <p className="num-tabular text-xs text-[var(--text-muted)]">
                来自 {item.invited_by_email} · {formatDateTime(item.created_at)}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className="primary-btn"
                disabled={respond.isPending}
                onClick={() => respond.mutate({ id: item.id, action: "accept" })}
              >
                接受
              </button>
              <button
                type="button"
                className="secondary-btn"
                disabled={respond.isPending}
                onClick={() => respond.mutate({ id: item.id, action: "decline" })}
              >
                拒绝
              </button>
            </div>
          </div>
        ))}
        {respond.isError && <div className="mt-3"><ApiFeedback error={respond.error} /></div>}
      </section>

      <ConfirmDialog
        open={pendingRemoveMember !== null}
        title="移除团队成员？"
        description={
          pendingRemoveMember
            ? `从此团队移除 ${pendingRemoveMember.email}？该成员在团队内未归档任务的负责人将被清空，其创建的团队 Agent 密钥也会永久删除。`
            : ""
        }
        confirmLabel="确认移除"
        loading={removeMember.isPending}
        onCancel={() => {
          if (!removeMember.isPending) setPendingRemoveMember(null);
        }}
        onConfirm={() => {
          if (pendingRemoveMember) removeMember.mutate(pendingRemoveMember.user_id);
        }}
      />

      <ConfirmDialog
        open={pendingWithdrawInvitation !== null}
        title="撤回团队邀请？"
        description={
          pendingWithdrawInvitation
            ? `撤回发送给 ${pendingWithdrawInvitation.invitee_email} 的邀请？`
            : ""
        }
        confirmLabel="确认撤回"
        loading={withdrawInvitation.isPending}
        onCancel={() => {
          if (!withdrawInvitation.isPending) setPendingWithdrawInvitation(null);
        }}
        onConfirm={() => {
          if (pendingWithdrawInvitation) withdrawInvitation.mutate(pendingWithdrawInvitation.id);
        }}
      />

      <ConfirmDialog
        open={confirmLeaveOpen}
        title={`退出 ${workspace.name}？`}
        description="退出后你在该团队中未归档任务的负责人将被清空，你在该团队创建的 Agent 密钥也会永久删除。"
        confirmLabel="确认退出"
        loading={leaveTeam.isPending}
        onCancel={() => {
          if (!leaveTeam.isPending) setConfirmLeaveOpen(false);
        }}
        onConfirm={() => leaveTeam.mutate()}
      />
    </div>
  );
}
