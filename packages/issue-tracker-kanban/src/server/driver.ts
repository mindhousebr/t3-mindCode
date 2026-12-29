import * as Effect from "effect/Effect";

import * as KanbanApi from "./KanbanApi.ts";
import * as KanbanIssueTracker from "./KanbanIssueTracker.ts";

/**
 * Mind's Kanban over its remote MCP endpoint. Needs the platform HttpClient, and the server's
 * `IssueTrackerHost` for the token saved in Settings.
 */
export const make = KanbanIssueTracker.make.pipe(
  Effect.provideServiceEffect(KanbanApi.KanbanApi, KanbanApi.make),
);
