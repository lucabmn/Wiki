export {
  API_KEY_PREFIX,
  createAuth,
  MCP_SCOPES,
  mcpOAuthEnabled,
  mcpResource,
  WORKSPACE_CLAIM,
  type Auth,
  type AuthSession,
} from "./server.ts";
export { sendMail } from "./mail.ts";
export { requireMcpAuth } from "@better-auth/mcp";
