import { createHttpMcpServer } from "./http";

const gatewayToken = process.env.EDGE_GATEWAY_TOKEN;
if (!gatewayToken) {
  throw new Error("EDGE_GATEWAY_TOKEN is required");
}

const rawPort = process.env.MCP_PORT ?? "3000";
const port = Number(rawPort);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid MCP_PORT: ${rawPort}`);
}

const server = createHttpMcpServer({
  apiBase: process.env.MCP_API_BASE ?? "http://api:8000",
  gatewayToken,
  allowedOrigins: (process.env.MCP_ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
});
server.listen(port, "0.0.0.0", () => {
  // Logs to stderr; stdio MCP uses stdout for protocol messages.
  console.error("Tasklutein HTTP MCP listening on port " + port);
});

function shutdown() {
  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref();
  server.close(() => {
    clearTimeout(forceExit);
    process.exit(0);
  });
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
