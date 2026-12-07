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
    <div role="alert" className="alert-danger">
      <p>{message}</p>
      {requestId && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <code className="break-all">请求 ID：{requestId}</code>
          <button type="button" className="compact-btn underline" onClick={() => void copyRequestId()}>
            {copied ? "已复制" : "复制请求 ID"}
          </button>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {isUnauthorized && (
          <a
            href="/api/session/login"
            className="secondary-btn text-xs"
          >
            重新登录
          </a>
        )}
        {onRetry && (
          <button
            type="button"
            className="danger-btn text-xs"
            onClick={onRetry}
          >
            重试
          </button>
        )}
      </div>
    </div>
  );
}
