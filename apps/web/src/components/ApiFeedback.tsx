import { useEffect, useState } from "react";
import { ApiError, formatApiError } from "../api/client";
import { copyToClipboard } from "../lib/format";

export function ApiFeedback({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const [copied, setCopied] = useState(false);
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  const isUnauthorized = error instanceof ApiError && error.status === 401;
  const message = formatApiError(error);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copyRequestId() {
    if (!requestId) return;
    if (await copyToClipboard(requestId)) {
      setCopied(true);
    }
  }

  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      <p>{message}</p>
      {requestId && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <code className="break-all">请求 ID：{requestId}</code>
          <button type="button" className="text-red-900 underline" onClick={() => void copyRequestId()}>
            {copied ? "已复制" : "复制请求 ID"}
          </button>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {isUnauthorized && (
          <a
            href="/api/session/login"
            className="rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-medium text-red-900"
          >
            重新登录
          </a>
        )}
        {onRetry && (
          <button
            type="button"
            className="rounded-lg border border-red-300 px-3 py-2 text-xs font-medium"
            onClick={onRetry}
          >
            重试
          </button>
        )}
      </div>
    </div>
  );
}
