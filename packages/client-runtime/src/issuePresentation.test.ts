import type { IssueDetail, IssueState } from "@t3tools/contracts/issue";
import { describe, expect, it } from "vite-plus/test";

import { issueWriteAccess, issueEditField, kanbanDetails } from "./issuePresentation.ts";

const workflow: ReadonlyArray<IssueState> = [
  { category: "open", name: "Backlog" },
  { category: "open", name: "Todo" },
  { category: "open", name: "In Progress" },
  { category: "closed", name: "Done", closeReason: "completed" },
  { category: "closed", name: "Canceled", closeReason: "canceled" },
  { category: "closed", name: "Duplicate", closeReason: "duplicate" },
];

function issue(overrides: { writable?: boolean; setState?: boolean; states?: typeof workflow }) {
  return {
    writable: overrides.writable ?? true,
    state: { category: "open", name: "Todo" },
    states: overrides.states ?? workflow,
    capabilities: {},
    viewerPermissions: { setState: overrides.setState ?? true },
  } as unknown as IssueDetail;
}

it("keeps the generated Kanban checklist out of the editable description", () => {
  const legacy = {
    ...issue({}),
    body: "Instructions\n\n## Checklist\n\n- [x] Test\n\n## Detalhes do cartão\n\n- **Prioridade:** high",
  };
  const kanban = kanbanDetails(legacy);
  expect(kanban.fields).toMatchObject({
    description: "Instructions",
    checklist: [{ text: "Test", done: true }],
    priority: "high",
  });
  const editor = issueEditField({ ...legacy, kanban }, false);
  expect(editor.original).toBe("Instructions");
  expect(editor.patch("Updated")).toEqual({ kanban: { description: "Updated" } });
});

describe("issueWriteAccess", () => {
  it("offers no state when the issue cannot be moved", () => {
    expect(issueWriteAccess(issue({ setState: false }), true).states).toEqual([]);
    expect(issueWriteAccess(issue({ writable: false }), true).states).toEqual([]);
    expect(issueWriteAccess(issue({}), false).states).toEqual([]);
    expect(issueWriteAccess(issue({ states: [] }), true).states).toEqual([]);
  });
});
