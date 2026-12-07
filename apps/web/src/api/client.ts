import type { Session } from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly requestId?: string,
    readonly payload?: Record<string, unknown>,
  ) {
    super(message);
  }
}

let activeWorkspaceId: string | null = null;
export function setApiWorkspaceId(id: string | null) {
  activeWorkspaceId = id;
}

const ERROR_CODE_MESSAGES: Record<string, string> = {
  user_disabled: "此账户已停用，请联系管理员。",
  registered_user_not_found: "该邮箱尚未注册 Tasklutein。",
  workspace_owner_required: "只有工作区所有者可以执行此操作。",
  workspace_owner_cannot_leave: "工作区所有者不能退出团队。",
  workspace_member_not_found: "所选负责人不是当前工作区成员。",
  workspace_not_found: "没有找到此工作区，或你已失去访问权限。",
  invitation_already_pending: "该用户已有待处理的邀请。",
  invitation_not_found: "没有找到这条邀请，或邀请已处理。",
  user_already_member: "该用户已经是当前团队成员。",
  task_archived: "任务已归档，当前处于只读状态。",
  task_not_archived: "只能清除已归档任务的历史记录。",
  task_version_conflict: "任务已被其他成员或 Agent 更新，请刷新后重试。",
  expected_version_required: "缺少任务版本号，请刷新页面后重试。",
  agent_token_forbidden: "只有密钥创建者或工作区所有者可以修改或删除此密钥。",
  comment_delete_forbidden: "只有评论作者或工作区所有者可以删除此评论。",
  request_too_large: "提交内容过大，请精简后重试。",
  database_unavailable: "数据库暂时不可用，请稍后重试。",
};

const VALIDATION_FIELD_LABELS: Record<string, string> = {
  title: "标题",
  description: "说明",
  status: "状态",
  assignee_user_id: "负责人",
  content: "内容",
  email: "邮箱",
  name: "名称",
  expires_at: "过期时间",
  score: "评分",
  verdict: "验收状态",
  note: "评语",
};

function formatValidationDetail(detail: unknown): string | undefined {
  if (!Array.isArray(detail) || detail.length === 0) return undefined;
  const parts = detail.map((item) => {
    if (typeof item === "string") return item;
    if (!item || typeof item !== "object") return "请求参数校验失败";
    const entry = item as { loc?: unknown; msg?: unknown };
    const loc = Array.isArray(entry.loc) ? entry.loc.map(String) : [];
    const fieldKey = loc.length > 0 ? loc[loc.length - 1] : "";
    const fieldLabel = VALIDATION_FIELD_LABELS[fieldKey] ?? fieldKey;
    const rawMsg = typeof entry.msg === "string" ? entry.msg : "格式不正确";
    if (rawMsg.includes("must be in the future")) return `${fieldLabel || "时间"}必须晚于当前时间`;
    if (rawMsg.includes("must not be blank")) return `${fieldLabel || "内容"}不能为空`;
    if (rawMsg.includes("email must be valid")) return "请输入有效的邮箱地址";
    return fieldLabel ? `${fieldLabel}：${rawMsg}` : rawMsg;
  });
  return parts.join("；");
}

export function formatApiError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code && error.code in ERROR_CODE_MESSAGES) {
      return ERROR_CODE_MESSAGES[error.code];
    }
    if (error.status === 401) {
      return "Cloudflare Access 会话无效或已失效，请重新登录。";
    }
    if (error.code === "validation_error" || error.status === 422) {
      const formatted = formatValidationDetail(error.payload?.detail);
      if (formatted) return formatted;
    }
    if (error.status === 404) {
      return "没有找到这条记录。";
    }
    if (error.status >= 500) {
      return "服务暂时不可用，请稍后重试。";
    }
    return error.message;
  }
  if (error instanceof TypeError) {
    return "网络连接失败，请检查网络后重试。";
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "请求失败，请稍后重试。";
}

async function apiError(response: Response): Promise<ApiError> {
  const rawText = await response.text().catch(() => "");
  let json: {
    detail?: unknown;
    error?: string;
    code?: unknown;
    request_id?: unknown;
  } = {};
  if (rawText) {
    try {
      json = JSON.parse(rawText) as typeof json;
    } catch {
      json = {};
    }
  }
  let detail: string | undefined;
  if (typeof json.detail === "string") {
    detail = json.detail;
  } else if (Array.isArray(json.detail)) {
    detail = json.detail
      .map((item: unknown) => {
        if (typeof item === "string") return item;
        if (!item || typeof item !== "object") return "Request validation failed";
        const entry = item as { loc?: unknown; msg?: unknown };
        const path = Array.isArray(entry.loc) ? entry.loc.map(String).join(".") : "";
        const message = typeof entry.msg === "string" ? entry.msg : "Request validation failed";
        return path ? `${path}: ${message}` : message;
      })
      .join("; ");
  }
  const structuredDetail =
    json.detail && typeof json.detail === "object" && !Array.isArray(json.detail)
      ? (json.detail as Record<string, unknown>)
      : undefined;
  return new ApiError(
    response.status,
    detail ||
      (typeof structuredDetail?.code === "string" ? structuredDetail.code : undefined) ||
      json.error ||
      "HTTP " + response.status,
    typeof json.code === "string"
      ? json.code
      : typeof structuredDetail?.code === "string"
        ? structuredDetail.code
        : undefined,
    typeof json.request_id === "string" ? json.request_id : undefined,
    { ...json, ...(structuredDetail ?? {}) },
  );
}

export async function probeSession(): Promise<Session | null> {
  const response = await fetch("/api/session/bootstrap", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
    cache: "no-store",
    credentials: "same-origin",
    redirect: "manual",
  });
  if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) {
    return null;
  }
  if (!response.ok) throw await apiError(response);
  return response.json() as Promise<Session>;
}

// Browser always talks to the same Cloudflare Worker origin.
// The Worker routes /api/* to origin; Vite proxies /api/* locally.
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/json");
  if (activeWorkspaceId) headers.set("X-Tasklutein-Workspace-ID", activeWorkspaceId);
  else headers.delete("X-Tasklutein-Workspace-ID");
  const response = await fetch("/api" + path, {
    ...options,
    headers,
    cache: "no-store",
    credentials: "same-origin",
    redirect: "manual",
  });
  if (response.type === "opaqueredirect") {
    window.location.assign("/api/session/login");
    throw new ApiError(401, "unauthorized", "unauthorized");
  }
  if (!response.ok) throw await apiError(response);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
