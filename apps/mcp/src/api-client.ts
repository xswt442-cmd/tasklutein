import { randomUUID } from "node:crypto";

export const DEFAULT_API_TIMEOUT_MS = 15_000;

export type McpApiConfig = {
  apiBase: string;
  agentToken: string;
  gatewayToken?: string;
  requestId?: string;
  timeoutMs?: number;
};

export function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      search.set(key, String(value));
    }
  }
  return search.size ? "?" + search.toString() : "";
}

const CONTROLLED_ERROR_STATUSES = new Set([400, 403, 404, 409, 422, 428, 503]);

export function createApiClient(config: McpApiConfig) {
  const endpoint = config.apiBase.replace(/\/$/, "");
  const timeoutMs = config.timeoutMs ?? DEFAULT_API_TIMEOUT_MS;

  return async function callApi(method: string, path: string, body?: unknown): Promise<unknown> {
    const headers: Record<string, string> = {
      Authorization: "Bearer " + config.agentToken,
      "Content-Type": "application/json",
      "X-Request-ID": config.requestId ?? randomUUID(),
    };
    if (config.gatewayToken) headers["X-Tasklutein-Gateway"] = config.gatewayToken;

    const response = await fetch(endpoint + "/api" + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      let parsed: unknown;
      if (CONTROLLED_ERROR_STATUSES.has(response.status)) {
        try {
          parsed = await response.json();
        } catch {
          parsed = undefined;
        }
      }

      if (typeof parsed === "object" && parsed !== null && "code" in parsed && typeof parsed.code === "string") {
        if (response.status === 409 && parsed.code === "task_version_conflict") {
          const details: Record<string, unknown> = { code: parsed.code };
          if ("detail" in parsed && typeof parsed.detail === "string") details.detail = parsed.detail;
          if ("request_id" in parsed && typeof parsed.request_id === "string") details.request_id = parsed.request_id;
          if ("latest_task" in parsed) details.latest_task = parsed.latest_task;
          throw new Error("Task version conflict (HTTP 409): " + JSON.stringify(details));
        }

        const safePayload: Record<string, unknown> = { code: parsed.code };
        if ("request_id" in parsed && typeof parsed.request_id === "string") {
          safePayload.request_id = parsed.request_id;
        }
        if ("detail" in parsed) {
          if (typeof parsed.detail === "string") {
            safePayload.detail = parsed.detail;
          } else if (response.status === 422 && Array.isArray(parsed.detail)) {
            safePayload.detail = parsed.detail
              .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
              .map((item) => ({
                loc: Array.isArray(item.loc) ? item.loc.map(String) : [],
                msg: typeof item.msg === "string" ? item.msg : "Invalid input",
              }));
          }
        }
        throw new Error(`Tasklutein API request failed (HTTP ${response.status}): ${JSON.stringify(safePayload)}`);
      }

      throw new Error("Tasklutein API request failed: HTTP " + response.status);
    }

    if (response.status === 204) return null;
    return response.json();
  };
}
