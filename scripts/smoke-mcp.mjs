import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const expected = JSON.parse(
  readFileSync(new URL("../apps/mcp/src/tool-names.json", import.meta.url), "utf8"),
);

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", "tsx", "apps/mcp/src/index.ts"],
  cwd: process.cwd(),
  env: {
    ...process.env,
    TASKLUTEIN_API_TOKEN: "local-smoke-agent-token-" + "a".repeat(40),
    TASKLUTEIN_API_BASE: "http://127.0.0.1:8000",
  },
});

const client = new Client({ name: "tasklutein-smoke", version: "0.1.3" });
let timer;
try {
  await Promise.race([
    (async () => {
      await client.connect(transport);
      const listed = await client.listTools();
      const actual = listed.tools.map((tool) => tool.name).sort();
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error("Unexpected MCP tools: " + actual.join(", "));
      }
      console.log("MCP stdio handshake ok:", actual.join(", "));
    })(),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("MCP stdio smoke timed out after 15s")), 15_000);
    }),
  ]);
} finally {
  clearTimeout(timer);
  await client.close().catch(() => {});
}
