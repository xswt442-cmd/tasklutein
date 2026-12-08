import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const expectedTools = JSON.parse(
  readFileSync(new URL("../apps/mcp/src/tool-names.json", import.meta.url), "utf8"),
);

const previewWebUrl = new URL(process.env.TASKLUTEIN_PREVIEW_URL ?? "https://dev.preview.tasklutein.xswt.fyi");
const previewMcpUrlValue = process.env.TASKLUTEIN_PREVIEW_MCP_URL;
const previewAccessCookie = process.env.TASKLUTEIN_PREVIEW_ACCESS_COOKIE ?? "";
const previewKey = process.env.TASKLUTEIN_PREVIEW_KEY ?? "";
const previewUser = process.env.TASKLUTEIN_PREVIEW_USER ?? "owner";
const suppliedAgentKey = process.env.TASKLUTEIN_PREVIEW_AGENT_KEY ?? "";
const previewWorkspaceId = process.env.TASKLUTEIN_PREVIEW_WORKSPACE_ID ?? "";
const userAgent = "Tasklutein-Preview-E2E/1.0";

const hasPreviewKey = previewKey.length >= 32;
const hasAccessCookie = previewAccessCookie.includes("CF_Authorization=");
if (!previewMcpUrlValue || (!hasPreviewKey && !hasAccessCookie) ||
    (previewUser !== "owner" && previewUser !== "member") ||
    (suppliedAgentKey && !suppliedAgentKey.startsWith("tlu_")) ||
    (previewWorkspaceId && !/^[0-9a-f-]{36}$/i.test(previewWorkspaceId))) {
  console.error("Preview E2E needs TASKLUTEIN_PREVIEW_KEY (or Web Access cookie) and dedicated MCP URL; an optional workspace ID and Agent key can select a team workspace.");
  process.exit(1);
}
const previewAuthHeaders = hasPreviewKey
  ? { "X-Tasklutein-Preview-Key": previewKey, "X-Tasklutein-Preview-User": previewUser }
  : { Cookie: previewAccessCookie };

const previewMcpUrl = new URL(previewMcpUrlValue);
if ([previewWebUrl, previewMcpUrl].some((url) => url.protocol !== "https:" || url.pathname !== "/")) {
  console.error("Preview Web and MCP endpoints must be HTTPS base URLs without a path.");
  process.exit(1);
}

let stage = "initialize";
let taskId;
let mcpCreatedTaskId;
let agentKey = suppliedAgentKey;
let temporaryAgentTokenName;
let temporaryAgentTokenId;
let createAttempted = false;
let mcpCreateAttempted = false;
let client;
let failed = false;
const marker = randomUUID();
const title = "[smoke-test] Tasklutein Preview E2E " + marker;
const mcpTitle = "[smoke-test] MCP created " + marker;
const userReport = "[smoke-test] Web report " + marker;
const agentReport = "[smoke-test] MCP Agent report " + marker;
const userComment = "[smoke-test] Web report comment " + marker;
const agentComment = "[smoke-test] MCP Agent report comment " + marker;

function safeErrorDetail(error) {
  if (!(error instanceof Error)) return "request failed";
  let msg = error.message
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/CF_Authorization=[^;\s]+/gi, "CF_Authorization=[redacted]")
    .replace(/tlu_[A-Za-z0-9_-]+/g, "[redacted-agent-key]");
  if (previewKey) msg = msg.replaceAll(previewKey, "[redacted-preview-key]");
  return msg.slice(0, 200);
}

async function webApiRequest(method, path, body, expectedStatus) {
  const response = await fetch(new URL(path, previewWebUrl), {
    method,
    headers: {
      ...previewAuthHeaders,
      Origin: previewWebUrl.origin,
      Accept: "application/json",
      "User-Agent": userAgent,
      ...(previewWorkspaceId ? { "X-Tasklutein-Workspace-ID": previewWorkspaceId } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status !== expectedStatus) {
    throw new Error("unexpected HTTP status " + response.status + " for " + method + " " + path);
  }
  if (response.status === 204 || response.status === 404) return undefined;
  return response.json();
}

try {
  stage = "bootstrap Preview Web identity";
  await webApiRequest("POST", "/api/session/bootstrap", {}, 200);
  const me = await webApiRequest("GET", "/api/me", undefined, 200);
  if (me.workspace.role !== "owner") {
    throw new Error("Preview E2E requires owner role in selected workspace for cleanup");
  }

  if (!agentKey) {
    stage = "create temporary workspace Agent key";
    temporaryAgentTokenName = "[smoke-test] Preview E2E " + marker;
    const token = await webApiRequest("POST", "/api/agent-tokens", {
      name: temporaryAgentTokenName,
    }, 201);
    agentKey = token.secret;
    temporaryAgentTokenId = token.token.id;
  }

  stage = "create task with Preview Web identity";
  createAttempted = true;
  const created = await webApiRequest("POST", "/api/tasks", {
    title,
    description: "Temporary [smoke-test] record for authenticated Preview API and MCP verification.",
  }, 201);
  taskId = created.task.id;

  stage = "read task back";
  let task = (await webApiRequest("GET", "/api/tasks/" + taskId, undefined, 200)).task;
  if (task.title !== title || task.status !== "todo") throw new Error("created task mismatch");

  stage = "update task status";
  task = (await webApiRequest(
    "PATCH", "/api/tasks/" + taskId, { status: "in_progress", expected_version: task.version }, 200,
  )).task;
  if (task.status !== "in_progress") throw new Error("updated task mismatch");

  stage = "create user report";
  const userResult = await webApiRequest("POST", "/api/tasks/" + taskId + "/reports", { content: userReport }, 201);
  if (userResult.report.source !== "user") throw new Error("user report attribution mismatch");
  const reportId = userResult.report.id;

  stage = "review user report as Web identity";
  const userReview = await webApiRequest("PUT", "/api/reports/" + reportId + "/review", {
    score: 5, verdict: "approved", note: "[smoke-test] review visible to MCP",
  }, 200);
  if (userReview.review.verdict !== "approved") throw new Error("user report review mismatch");

  stage = "create Web report comment";
  const userCommentResult = await webApiRequest(
    "POST", "/api/reports/" + reportId + "/comments", { content: userComment }, 201,
  );
  if (userCommentResult.comment.source !== "user") throw new Error("user comment attribution mismatch");

  stage = "connect to remote Preview MCP";
  client = new Client({ name: "tasklutein-preview-e2e", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("/mcp", previewMcpUrl), {
    requestInit: { headers: { Authorization: "Bearer " + agentKey, "User-Agent": userAgent } },
    fetch: (input, init) =>
      fetch(input, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(20_000),
      }),
  });
  await client.connect(transport);

  stage = "list MCP tools";
  const toolNames = (await client.listTools()).tools.map((tool) => tool.name);
  for (const required of expectedTools) {
    if (!toolNames.includes(required)) throw new Error("required tool missing: " + required);
  }

  stage = "verify MCP workspace matches Web workspace";
  const whoamiResult = await client.callTool({ name: "get_whoami", arguments: {} });
  const whoamiText = whoamiResult.content.find((item) => item.type === "text")?.text;
  const whoamiValue = whoamiText ? JSON.parse(whoamiText) : undefined;
  if (whoamiResult.isError || whoamiValue?.workspace_id !== me.workspace.id) {
    throw new Error("Preview Agent key workspace does not match selected Web workspace");
  }

  stage = "call create_task and get_task through MCP";
  mcpCreateAttempted = true;
  const mcpCreate = await client.callTool({
    name: "create_task",
    arguments: { title: mcpTitle, status: "todo" },
  });
  const mcpCreateText = mcpCreate.content.find((item) => item.type === "text")?.text;
  mcpCreatedTaskId = mcpCreateText ? JSON.parse(mcpCreateText).task?.id : undefined;
  if (mcpCreate.isError || !mcpCreatedTaskId) {
    throw new Error("MCP create_task failed");
  }
  const mcpGet = await client.callTool({ name: "get_task", arguments: { id: mcpCreatedTaskId } });
  const mcpGetText = mcpGet.content.find((item) => item.type === "text")?.text;
  const mcpGetValue = mcpGetText ? JSON.parse(mcpGetText) : undefined;
  if (
    mcpGet.isError ||
    mcpGetValue?.task?.id !== mcpCreatedTaskId ||
    !Array.isArray(mcpGetValue?.reports) ||
    typeof mcpGetValue?.reports_total !== "number"
  ) {
    throw new Error("MCP flattened get_task mismatch");
  }

  stage = "call list_tasks";
  const taskList = await client.callTool({ name: "list_tasks", arguments: { q: marker } });
  const taskListText = taskList.content.find((item) => item.type === "text")?.text;
  const taskListValue = taskListText ? JSON.parse(taskListText) : undefined;
  const listedTask = taskListValue?.tasks.find((item) => item.id === taskId);
  if (taskList.isError || !taskListText || !listedTask || listedTask.version !== task.version) {
    throw new Error("MCP task listing mismatch");
  }

  stage = "update task through MCP with the listed version";
  const mcpUpdate = await client.callTool({
    name: "update_task",
    arguments: { id: taskId, expected_version: listedTask.version, description: "[smoke-test] MCP versioned update " + marker },
  });
  if (mcpUpdate.isError) throw new Error("MCP versioned task update failed");
  const staleUpdate = await client.callTool({
    name: "update_task",
    arguments: { id: taskId, expected_version: listedTask.version, title: "[smoke-test] stale update " + marker },
  });
  const staleUpdateText = staleUpdate.content.find((item) => item.type === "text")?.text;
  if (!staleUpdate.isError || !staleUpdateText?.includes("task_version_conflict")) {
    throw new Error("MCP stale task update was not rejected");
  }

  stage = "call add_report";
  const agentResult = await client.callTool({ name: "add_report", arguments: { task_id: taskId, content: agentReport } });
  if (agentResult.isError) throw new Error("MCP report call failed");

  stage = "read report page through MCP";
  const reportPage = await client.callTool({ name: "list_reports", arguments: { task_id: taskId, limit: 10, offset: 0 } });
  const reportPageText = reportPage.content.find((item) => item.type === "text")?.text;
  if (
    reportPage.isError || !reportPageText ||
    !JSON.parse(reportPageText).reports.some((report) => report.source === "agent" && report.content === agentReport)
  ) throw new Error("MCP report page mismatch");

  stage = "create Agent report comment";
  const agentCommentResult = await client.callTool({
    name: "add_report_comment", arguments: { report_id: reportId, content: agentComment },
  });
  if (agentCommentResult.isError) throw new Error("MCP comment call failed");

  stage = "read report comments through MCP";
  const commentPage = await client.callTool({
    name: "list_report_comments", arguments: { report_id: reportId, limit: 25, offset: 0 },
  });
  const commentPageText = commentPage.content.find((item) => item.type === "text")?.text;
  if (commentPage.isError || !commentPageText) throw new Error("MCP comment listing failed");
  const agentComments = JSON.parse(commentPageText).comments;
  if (!agentComments.some((comment) => comment.source === "agent" && comment.content === agentComment)) {
    throw new Error("Agent comment readback or attribution mismatch");
  }

  stage = "read human report reviews through MCP";
  const reviewResult = await client.callTool({ name: "list_report_reviews", arguments: { report_id: reportId } });
  const reviewText = reviewResult.content.find((item) => item.type === "text")?.text;
  if (
    reviewResult.isError || !reviewText ||
    !JSON.parse(reviewText).reviews.some((review) => review.verdict === "approved" && review.note === "[smoke-test] review visible to MCP")
  ) throw new Error("MCP review readback mismatch");

  stage = "read both reports through the Web API";
  const reports = (await webApiRequest("GET", "/api/tasks/" + taskId + "/reports", undefined, 200)).reports;
  const hasUser = reports.some((report) => report.source === "user" && report.content === userReport);
  const hasAgent = reports.some((report) => report.source === "agent" && report.content === agentReport);
  if (!hasUser || !hasAgent) throw new Error("report readback or attribution mismatch");

  stage = "read report comments through the Web API";
  const comments = (await webApiRequest(
    "GET", "/api/reports/" + reportId + "/comments?limit=25&offset=0", undefined, 200,
  )).comments;
  if (
    !comments.some((comment) => comment.source === "user" && comment.content === userComment) ||
    !comments.some((comment) => comment.source === "agent" && comment.content === agentComment)
  ) throw new Error("Web comment readback or attribution mismatch");
} catch (error) {
  console.error("FAIL Preview API/MCP E2E at stage: " + stage + " (" + safeErrorDetail(error) + ")");
  failed = true;
} finally {
  if (client) await client.close().catch(() => {});
  if (createAttempted || mcpCreateAttempted) {
    if ((createAttempted && !taskId) || (mcpCreateAttempted && !mcpCreatedTaskId)) {
      try {
        stage = "find task after ambiguous create response";
        const tasks = (await webApiRequest("GET", `/api/tasks?q=${encodeURIComponent(marker)}`, undefined, 200)).tasks;
        if (createAttempted && !taskId) {
          const matches = tasks.filter((task) => task.title === title);
          if (matches.length > 1) throw new Error("ambiguous smoke task match");
          taskId = matches[0]?.id;
        }
        if (mcpCreateAttempted && !mcpCreatedTaskId) {
          const mcpMatches = tasks.filter((task) => task.title === mcpTitle);
          if (mcpMatches.length > 1) throw new Error("ambiguous MCP smoke task match");
          mcpCreatedTaskId = mcpMatches[0]?.id;
        }
      } catch {
        console.error("FAIL Preview E2E cleanup lookup for ambiguous create response; inspect Preview before rerunning.");
        failed = true;
      }
    }
    if (mcpCreatedTaskId) {
      try {
        stage = "cleanup MCP-created Preview task";
        await webApiRequest("DELETE", "/api/tasks/" + mcpCreatedTaskId, undefined, 204);
      } catch {
        console.error("FAIL Preview E2E cleanup for the MCP-created task; inspect Preview before rerunning.");
        failed = true;
      }
    }
    if (taskId) {
      try {
        stage = "cleanup tagged Preview task";
        await webApiRequest("DELETE", "/api/tasks/" + taskId, undefined, 204);
        await webApiRequest("GET", "/api/tasks/" + taskId, undefined, 404);
        await webApiRequest("GET", "/api/tasks/" + taskId + "/reports", undefined, 404);
      } catch {
        console.error("FAIL Preview E2E cleanup for the uniquely tagged task; inspect Preview before rerunning.");
        failed = true;
      }
    }
  }
  if (temporaryAgentTokenName) {
    try {
      stage = "cleanup temporary Preview Agent key";
      let tokenId = temporaryAgentTokenId;
      if (!tokenId) {
        const tokenList = await webApiRequest("GET", "/api/agent-tokens", undefined, 200);
        const matches = tokenList.tokens.filter((token) => token.name === temporaryAgentTokenName);
        if (matches.length > 1) throw new Error("ambiguous temporary Agent key match");
        tokenId = matches[0]?.id;
      }
      if (tokenId) await webApiRequest("DELETE", "/api/agent-tokens/" + tokenId, undefined, 204);
    } catch {
      console.error("FAIL Preview E2E cleanup for temporary Agent key; inspect Preview Settings before rerunning.");
      failed = true;
    }
  }
}

if (failed) process.exitCode = 1;
else console.log("PASS Preview API/MCP E2E: Access identity, Web CRUD/read-after-write, MCP task/report/comment tools, attribution, and tagged-task cleanup.");
