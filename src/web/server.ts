#!/usr/bin/env node
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { loadLocalEnvIfPresent } from "../cli/check-sources.js";
import { createWebRequestHandler } from "./handler.js";

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
loadLocalEnvIfPresent(projectRoot);

const PORT = Number(process.env.WEB_PORT ?? process.env.PORT ?? 3334);
const HOST = process.env.HOST ?? "127.0.0.1";

const handler = createWebRequestHandler({ projectRoot, mode: "local" });
const server = createServer((req, res) => {
  void handler(req, res);
});

server.listen(PORT, HOST, () => {
  console.log(`mi-mcp-empleo Web + MCP escuchando en http://${HOST}:${PORT}`);
  console.log(`Endpoint MCP Streamable HTTP: http://${HOST}:${PORT}/api/mcp`);
});
