export { type ToolContext, pageUrl } from "./context.ts";
export { createOctavoMcpServer, SERVER_NAME, SERVER_VERSION, serverInstructions } from "./server.ts";
// The web app mounts the server with the SDK's web-standard handler; re-exported so it needs no direct SDK dependency.
export { createMcpHandler } from "@modelcontextprotocol/server";
