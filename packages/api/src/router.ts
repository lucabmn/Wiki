import type { InferRouterInputs, InferRouterOutputs, RouterClient } from "@orpc/server";
import { auditRouter } from "./routers/audit.ts";
import { commentRouter } from "./routers/comment.ts";
import { companyAiRouter } from "./routers/company-ai.ts";
import { eventsRouter } from "./routers/events.ts";
import { fileRouter } from "./routers/file.ts";
import { groupsRouter } from "./routers/groups.ts";
import { inboxRouter } from "./routers/inbox.ts";
import { integrationRouter } from "./routers/integration.ts";
import { meRouter } from "./routers/me.ts";
import { notesRouter } from "./routers/notes.ts";
import { pageRouter } from "./routers/page.ts";
import { proposalsRouter } from "./routers/proposals.ts";
import { readRequestsRouter } from "./routers/read-requests.ts";
import { searchRouter } from "./routers/search.ts";
import { shareRouter } from "./routers/share.ts";
import { spaceRouter } from "./routers/space.ts";
import { ssoRouter } from "./routers/sso.ts";
import { tasksRouter } from "./routers/tasks.ts";
import { templatesRouter } from "./routers/templates.ts";
import { webhooksRouter } from "./routers/webhooks.ts";
import { workspaceRouter } from "./routers/workspace.ts";

export const router = {
  workspace: workspaceRouter,
  space: spaceRouter,
  groups: groupsRouter,
  page: pageRouter,
  share: shareRouter,
  notes: notesRouter,
  me: meRouter,
  audit: auditRouter,
  search: searchRouter,
  file: fileRouter,
  comment: commentRouter,
  tasks: tasksRouter,
  integration: integrationRouter,
  sso: ssoRouter,
  proposals: proposalsRouter,
  inbox: inboxRouter,
  events: eventsRouter,
  webhooks: webhooksRouter,
  companyAi: companyAiRouter,
  templates: templatesRouter,
  readRequests: readRequestsRouter,
};

export type AppRouter = typeof router;
export type AppClient = RouterClient<AppRouter>;
export type AppInputs = InferRouterInputs<AppRouter>;
export type AppOutputs = InferRouterOutputs<AppRouter>;
