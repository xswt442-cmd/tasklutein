const previewWebUrl = new URL(process.env.TASKLUTEIN_PREVIEW_URL ?? "https://dev.preview.tasklutein.xswt.fyi");
const previewMcpUrlValue = process.env.TASKLUTEIN_PREVIEW_MCP_URL;
const originUrl = new URL(process.env.TASKLUTEIN_PREVIEW_ORIGIN ?? "https://preview-origin-tasklutein.xswt.fyi");
const accessCookie = process.env.TASKLUTEIN_PREVIEW_ACCESS_COOKIE ?? "";
const previewKey = process.env.TASKLUTEIN_PREVIEW_KEY ?? "";
const previewUser = process.env.TASKLUTEIN_PREVIEW_USER ?? "owner";
const authHeaders = previewKey
  ? { "X-Tasklutein-Preview-Key": previewKey, "X-Tasklutein-Preview-User": previewUser }
  : accessCookie
    ? { Cookie: accessCookie }
    : undefined;

if (!previewMcpUrlValue) {
  throw new Error("TASKLUTEIN_PREVIEW_MCP_URL must point to the dedicated Preview MCP hostname");
}
const previewMcpUrl = new URL(previewMcpUrlValue);
if ([previewWebUrl, previewMcpUrl, originUrl].some((url) => url.protocol !== "https:" || url.pathname !== "/")) {
  throw new Error("Preview smoke endpoints must be HTTPS base URLs without a path");
}

const checks = [
  {
    name: "Public Preview frontend",
    url: previewWebUrl,
    method: "GET",
    expectedStatuses: [200],
    expectedText: (text, response) => {
      const contentType = response.headers.get("content-type") ?? "";
      return (
        contentType.includes("text/html") &&
        !text.includes("cdn-cgi/access/login") &&
        (text.includes('<div id="root"') || text.includes("Tasklutein"))
      );
    },
    headers: { Accept: "text/html,application/xhtml+xml" },
  },
  {
    name: "Public Preview API health",
    url: new URL("/api/health", previewWebUrl),
    method: "GET",
    expectedStatuses: [200],
    expectedBody: (body) => body?.status === "ok",
    headers: { Origin: previewWebUrl.origin },
  },
  {
    name: "Preview Web host blocks unauthenticated API access",
    url: new URL("/api/tasks", previewWebUrl),
    method: "GET",
    expectedStatuses: [302, 401, 403],
    expectedBody: () => true,
    headers: { Origin: previewWebUrl.origin },
  },
];

if (authHeaders) checks.push(
  {
    name: "Authenticated Preview API health",
    url: new URL("/api/health", previewWebUrl),
    method: "GET",
    expectedStatuses: [200],
    expectedBody: (body) => body?.status === "ok",
    headers: { ...authHeaders, Origin: previewWebUrl.origin },
  },
  {
    name: "Preview Web host rejects MCP paths",
    url: new URL("/mcp", previewWebUrl),
    method: "GET",
    expectedStatuses: [404],
    expectedBody: (body) => body?.code === "path_not_allowed",
    headers: { ...authHeaders, Origin: previewWebUrl.origin },
  },
);

checks.push(
  {
    name: "Preview MCP host rejects static assets",
    url: previewMcpUrl,
    method: "GET",
    expectedStatuses: [404],
    expectedBody: (body) => body?.code === "path_not_allowed",
  },
  {
    name: "Preview MCP host rejects Web API paths",
    url: new URL("/api/health", previewMcpUrl),
    method: "GET",
    expectedStatuses: [404],
    expectedBody: (body) => body?.code === "path_not_allowed",
  },
  {
    name: "Preview MCP rejects anonymous access",
    url: new URL("/mcp", previewMcpUrl),
    method: "GET",
    expectedStatuses: [401],
    expectedBody: (body) => body?.detail === "unauthorized",
  },
  {
    name: "Preview origin blocks unauthenticated API health",
    url: new URL("/api/health", originUrl),
    method: "GET",
    expectedStatuses: [403],
    expectedBody: (body) => body?.detail === "invalid_gateway",
  },
  {
    name: "Preview origin blocks unauthenticated MCP access",
    url: new URL("/mcp", originUrl),
    method: "GET",
    expectedStatuses: [403],
    expectedBody: (body) => body?.detail === "invalid_gateway",
  },
);

let failed = false;
for (const check of checks) {
  try {
    const response = await fetch(check.url, {
      method: check.method,
      redirect: "manual",
      headers: { Accept: "application/json", ...check.headers },
      signal: AbortSignal.timeout(15_000),
    });
    const rawText = await response.text();
    let body;
    try {
      body = JSON.parse(rawText);
    } catch {
      body = undefined;
    }
    const bodyOk = check.expectedText
      ? check.expectedText(rawText, response)
      : check.expectedBody(body);
    const ok = check.expectedStatuses.includes(response.status) && bodyOk;
    console.log(`${ok ? "PASS" : "FAIL"} ${check.name}: HTTP ${response.status}`);
    if (!ok) failed = true;
  } catch (error) {
    console.error(`FAIL ${check.name}: ${error instanceof Error ? error.message : "request failed"}`);
    failed = true;
  }
}

if (failed) process.exitCode = 1;
