import { resolve } from "node:path";
import { createWebRequestHandler } from "../dist/web/handler.js";

const projectRoot = resolve(process.cwd());
const handler = createWebRequestHandler({
  projectRoot,
  mode: "cloud"
});

export default async function vercelHandler(req, res) {
  await handler(req, res);
}
