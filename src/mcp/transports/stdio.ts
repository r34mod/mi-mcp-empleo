#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createEmpleoMcpServer } from "../server.js";

async function main() {
  const server = createEmpleoMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("mi-mcp-empleo conectado por stdio y listo para recibir peticiones MCP.");
}

main().catch((err) => {
  console.error("Error fatal iniciando servidor MCP (stdio):", err);
  process.exit(1);
});
