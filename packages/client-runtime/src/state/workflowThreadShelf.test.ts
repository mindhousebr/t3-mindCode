import { expect, it } from "vite-plus/test";

import { WORKFLOW_SHELF_FINISHED_COUNT, workflowThreadShelf } from "./workflowThreadShelf.ts";

const thread = (
  id: string,
  minute: number,
  status: "running" | "ready" | null,
  extra: object = {},
) =>
  ({
    id,
    archivedAt: null,
    updatedAt: `2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`,
    lineage: { workflowStep: true },
    runtime: status === null ? null : { status },
    ...extra,
  }) as never;

it("lists only workflow sessions, those still going before the latest that ended", () => {
  const ended = Array.from({ length: WORKFLOW_SHELF_FINISHED_COUNT + 1 }, (_, index) =>
    thread(`ended-${index}`, 10 + index, null),
  );
  const shelf = workflowThreadShelf([
    thread("going", 1, "running"),
    ...ended,
    thread("archived", 50, "running", { archivedAt: "2026-01-01T00:00:00.000Z" }),
    thread("ordinary", 51, "running", { lineage: {} }),
  ]);
  expect(shelf.map((row: { id: string }) => row.id)).toEqual([
    "going",
    "ended-5",
    "ended-4",
    "ended-3",
    "ended-2",
    "ended-1",
  ]);
});
