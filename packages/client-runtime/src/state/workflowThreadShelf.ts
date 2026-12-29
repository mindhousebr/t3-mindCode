import type { EnvironmentThreadShell } from "./models.ts";
import { resolveThreadListStatus, type ThreadListStatus } from "./threadStatus.ts";

/** Finished sessions kept on the shelf; the Workflows page has every run. */
export const WORKFLOW_SHELF_FINISHED_COUNT = 5;

const ENDED: ReadonlySet<ThreadListStatus> = new Set(["ready", "failed", "limited"]);

/**
 * The threads workflow runs opened, which every other list leaves out: those still going first,
 * then the latest few that ended.
 */
export function workflowThreadShelf<
  T extends Pick<EnvironmentThreadShell, "archivedAt" | "lineage" | "updatedAt"> &
    Parameters<typeof resolveThreadListStatus>[0],
>(threads: ReadonlyArray<T>): ReadonlyArray<T> {
  const live: T[] = [];
  const ended: T[] = [];
  for (const thread of threads) {
    if (thread.lineage.workflowStep !== true || thread.archivedAt !== null) continue;
    (ENDED.has(resolveThreadListStatus(thread)) ? ended : live).push(thread);
  }
  const newestFirst = (left: T, right: T) =>
    Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
  live.sort(newestFirst);
  ended.sort(newestFirst);
  return [...live, ...ended.slice(0, WORKFLOW_SHELF_FINISHED_COUNT)];
}
