/**
 * Local stdio MCP entrypoint.
 * Environment variables:
 *   TASKLUTEIN_API_TOKEN (required): personal or team Agent key
 *   TASKLUTEIN_API_BASE (optional): FastAPI base URL, default http://127.0.0.1:8000
 *   TASKLUTEIN_GATEWAY_TOKEN (optional): gateway secret when talking to a protected origin
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createTaskluteinMcpServer } from "./server";

const personalAgentKey = process.env.TASKLUTEIN_API_TOKEN;
if (!personalAgentKey || personalAgentKey.length < 32 || personalAgentKey.startsWith("REPLACE_WITH")) {
  throw new Error("TASKLUTEIN_API_TOKEN must be set to a valid Agent Key");
}
const server = createTaskluteinMcpServer({
  apiBase: process.env.TASKLUTEIN_API_BASE ?? "http://127.0.0.1:8000",
  agentToken: personalAgentKey,
  gatewayToken: process.env.TASKLUTEIN_GATEWAY_TOKEN,
});
await server.connect(new StdioServerTransport());
