import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  IssueListEntry,
  IssueListResult,
  IssueTrackerKind,
  IssueTrackerSummary,
} from "@t3tools/contracts/issue";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  applyIssueContinuations,
  continueIssuePage,
  groupIssues,
  kanbanBoards,
  kanbanDestination,
  holdIssuePages,
  issueCursorsForHost,
  issueFilterScopes,
  rereadIssuePage,
} from "./issueList.ts";

const environmentId = "env-1" as EnvironmentId;
const api = "api" as ProjectId;

function entry(overrides: Partial<IssueListEntry> & { key: string }): IssueListEntry {
  return {
    tracker: "github" as IssueTrackerKind,
    host: "github.com",
    scope: "acme/api",
    displayKey: `#${overrides.key}`,
    title: `Issue ${overrides.key}`,
    url: `https://github.com/acme/api/issues/${overrides.key}`,
    author: null,
    state: { category: "open", name: "open" },
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    closedAt: null,
    assignees: [],
    labels: [],
    commentCount: 0,
    projectId: api,
    projectTitle: "api",
    ...overrides,
  };
}

function answer(overrides: Partial<IssueListResult>): IssueListResult {
  return { viewers: {}, trackers: [], entries: [], errors: [], nextCursors: {}, ...overrides };
}

function hold(first: IssueListResult) {
  return holdIssuePages([[environmentId, first]], new Map()).get(environmentId)!;
}

describe("Mind Kanban", () => {
  const tracker = "kanban" as IssueTrackerKind;
  const card = (key: string, name: string, position?: number) => ({
    ...entry({
      key,
      tracker,
      state: { name, category: name === "Concluído" ? "closed" : "open" },
      ...(position !== undefined ? { boardCard: { columnId: name, position } } : {}),
    }),
    environmentId,
  });
  it("keeps the workflow order on older servers even when testing changed most recently", () => {
    const cards = [card("1", "Em teste"), card("2", "Concluído"), card("3", "A fazer")];
    const { projects, current } = kanbanBoards(new Map(), cards, "acme/api", mSource);
    expect(current.columns.map((c) => c.name)).toEqual(["A fazer", "Em teste", "Concluído"]);
    expect(kanbanDestination(projects[0]!, cards[2]!, "Em teste", false)).toEqual({
      state: "Em teste",
    });
  });
  const ORDER = [
    "A fazer",
    "Em desenvolvimento",
    "Em teste",
    "Para produção",
    "Validar em produção",
    "Concluído",
  ];
  const states = ORDER.map((name) => ({
    name,
    category: name === "Concluído" ? ("closed" as const) : ("open" as const),
  }));
  it("shows the columns in the Kanban's own order, whichever cards changed last", () => {
    const cards = [card("1", "Validar em produção"), card("2", "Em desenvolvimento")];
    const legacy = kanbanBoards(new Map(), cards, "acme/api", mSource, {
      scope: "acme/api",
      states,
    });
    expect(legacy.current.columns.map((c) => c.name)).toEqual(ORDER);
    // Earlier servers do not say the order on mobile, which has only the rows.
    const rows = [...cards, card("3", "Para produção"), card("4", "Em teste")];
    expect(
      kanbanBoards(new Map(), rows, "acme/api", mSource).current.columns.map((c) => c.name),
    ).toEqual(["Em desenvolvimento", "Em teste", "Para produção", "Validar em produção"]);
  });
  it("keeps the order the server gives, even when it does not follow the stages", () => {
    const names = ["Novo", ...ORDER];
    const held = new Map([
      [
        environmentId,
        {
          answer: {
            trackers: [],
            scopes: [
              {
                tracker,
                scope: "acme/api",
                host: "example.org",
                projectId: "p1",
                board: {
                  name: "Api",
                  columns: names.map((name) => ({
                    id: name,
                    name,
                    stage: name === "A fazer" ? "todo" : "other",
                    count: 0,
                  })),
                },
              },
            ],
          },
        },
      ],
    ]) as never;
    expect(
      kanbanBoards(
        held,
        [card("1", "Validar em produção", 0)],
        "acme/api",
        mSource,
      ).current.columns.map((c) => c.name),
    ).toEqual(names);
  });
  it("moves within a filtered column using original board positions and keeps the project boundary", () => {
    const first = card("1", "A fazer", 0),
      last = card("2", "A fazer", 7);
    const other = { ...last, scope: "other", url: "https://example.org/2" };
    const { projects } = kanbanBoards(new Map(), [last, other, first], "acme/api", mSource);
    const board = projects.find((p) => p.scope === "acme/api")!;
    expect(board.columns[0]?.cards).toEqual([first, last]);
    expect(kanbanDestination(board, first, "todo", true, last, true)).toMatchObject({
      position: 7,
    });
    expect(kanbanDestination(board, first, "todo", true, last, false)).toMatchObject({
      position: 6,
    });
    expect(kanbanDestination(board, last, "todo", true, first, false)).toMatchObject({
      position: 0,
    });
    expect(kanbanDestination(board, first, "todo", true, other)).toBeNull();
    expect(kanbanDestination(board, other, "todo", true, first)).toBeNull();
  });
  it("keeps only the connected account's cards, with every column and board positions", () => {
    const by = (key: string, name: string, position: number, login: string) => ({
      ...card(key, name, position),
      assignees: [{ login, name: null, avatarUrl: null }],
    });
    const column = (id: string, stage: string) => ({ id, name: id, stage, count: 2 });
    const held = (viewer?: string) =>
      new Map([
        [
          environmentId,
          {
            answer: {
              trackers: [],
              scopes: [
                {
                  tracker,
                  scope: "acme/api",
                  host: "example.org",
                  projectId: "p1",
                  board: {
                    name: "Api",
                    columns: [column("A fazer", "todo"), column("Em desenvolvimento", "doing")],
                    ...(viewer ? { viewer } : {}),
                  },
                },
              ],
            },
          },
        ],
      ]) as never;
    const mine = by("1", "A fazer", 0, "maxcode");
    const theirs = by("2", "A fazer", 1, "ana");
    const rows = [mine, theirs, by("3", "Em desenvolvimento", 0, "ana")];
    const filtered = kanbanBoards(held("maxcode"), rows, "acme/api", mSource, null, true);
    expect(filtered.canFilterMine).toBe(true);
    expect(filtered.current.columns.map((c) => [c.id, c.count, c.cards])).toEqual([
      ["A fazer", 1, [mine]],
      ["Em desenvolvimento", 0, []],
    ]);
    const overview = kanbanBoards(held("maxcode"), rows, "", mSource, null, true).current;
    expect(overview.columns.map((c) => [c.id, c.count])).toEqual([
      ["todo", 1],
      ["doing", 0],
      ["review", 0],
      ["done", 0],
    ]);
    expect(
      kanbanDestination(filtered.projects[0]!, mine, "Em desenvolvimento", false),
    ).toMatchObject({ columnId: "Em desenvolvimento" });
    // A server that names no account cannot filter, so a saved link still shows every card.
    const unknown = kanbanBoards(held(), rows, "acme/api", mSource, null, true);
    expect(unknown.canFilterMine).toBe(false);
    expect(unknown.current.columns[0]?.cards).toEqual([mine, theirs]);
  });
});

describe("continueIssuePage", () => {
  const failure = { projectId: api, projectTitle: "api", message: "rate limited" };
  const firstPageFailure = { projectId: "web" as ProjectId, projectTitle: "web", message: "boom" };
  const cursors = { "github.com acme/api": "c1", "linear.app ENG": "l1" };

  it("drops a continuation's error once a retry of the same cursors works", () => {
    const first = hold(answer({ errors: [firstPageFailure], nextCursors: cursors }));
    const failed = continueIssuePage(
      first,
      answer({ errors: [failure], nextCursors: cursors }),
      cursors,
    );
    expect(failed.errors.map((error) => error.message)).toEqual(["boom", "rate limited"]);
    // The server keeps a failed scope's cursor, so only a retry may ask for that page again.
    expect(failed.moreFailed).toBe(true);
    const retried = continueIssuePage(failed, answer({ entries: [entry({ key: "2" })] }), cursors);
    // The first page's failure has no cursor, so no continuation retried it.
    expect(retried.errors.map((error) => error.message)).toEqual(["boom"]);
    expect(retried.moreFailed).toBe(false);
  });

  it("moves only the cursors asked for and keeps the other trackers' errors", () => {
    const first = hold(answer({ nextCursors: cursors }));
    const linear = issueCursorsForHost(cursors, "linear.app");
    expect(linear).toEqual({ "linear.app ENG": "l1" });
    const linearFailed = continueIssuePage(
      first,
      answer({ errors: [failure], nextCursors: linear }),
      linear,
    );
    const github = issueCursorsForHost(linearFailed.nextCursors, "github.com");
    const next = continueIssuePage(
      linearFailed,
      answer({ entries: [entry({ key: "2" })], nextCursors: { "github.com acme/api": "c2" } }),
      github,
    );
    expect(next.nextCursors).toEqual({ "github.com acme/api": "c2", "linear.app ENG": "l1" });
    expect(next.errors).toEqual([failure]);
    const done = continueIssuePage(
      next,
      answer({}),
      issueCursorsForHost(next.nextCursors, "github.com"),
    );
    expect(done.nextCursors).toEqual({ "linear.app ENG": "l1" });
  });
});

describe("holdIssuePages", () => {
  it("keeps the loaded pages when a refresh after a ticket action changes the first page", () => {
    const cursors = { "github.com acme/api": "page-2" };
    const first = answer({ entries: [entry({ key: "3" })], nextCursors: cursors });
    const continued = continueIssuePage(
      hold(first),
      answer({ entries: [entry({ key: "2" }), entry({ key: "1" })] }),
      cursors,
    );
    // Closing #1 moves it to the top of the first page the refresh reads.
    const refreshed = answer({
      entries: [entry({ key: "1", updatedAt: "2026-10-02T00:00:00.000Z" }), entry({ key: "3" })],
      nextCursors: cursors,
    });
    const held = holdIssuePages(
      [[environmentId, refreshed]],
      new Map([[environmentId, continued]]),
    ).get(environmentId)!;
    expect(held.entries.map((issue) => issue.key)).toContain("2");
  });

  it("keeps a continuation that answers after a refresh replaced its first page", () => {
    const cursors = { "github.com acme/api": "page-2" };
    const first = answer({ entries: [entry({ key: "3" })], nextCursors: cursors });
    const page = hold(first);
    const refreshed = answer({
      entries: [entry({ key: "4" }), entry({ key: "3" })],
      nextCursors: cursors,
    });
    const pages = holdIssuePages([[environmentId, refreshed]], new Map([[environmentId, page]]));
    const continued = applyIssueContinuations(pages, [[environmentId, refreshed]], "", [
      { environmentId, page, result: answer({ entries: [entry({ key: "2" })] }), cursors },
    ]);
    const held = holdIssuePages([[environmentId, refreshed]], continued).get(environmentId)!;
    expect(held.entries.map((issue) => issue.key)).toEqual(["3", "2"]);
    expect(held.rereading).toBe(refreshed);
  });

  it("starts over when the list's filters change", () => {
    const cursors = { "github.com acme/api": "page-2" };
    const first = holdIssuePages(
      [[environmentId, answer({ entries: [entry({ key: "3" })], nextCursors: cursors })]],
      new Map(),
      "open",
    ).get(environmentId)!;
    const continued = continueIssuePage(first, answer({ entries: [entry({ key: "2" })] }), cursors);
    const closed = answer({ entries: [entry({ key: "1" })], nextCursors: cursors });
    const held = holdIssuePages(
      [[environmentId, closed]],
      new Map([[environmentId, continued]]),
      "closed",
    ).get(environmentId)!;
    expect(held.entries.map((issue) => issue.key)).toEqual(["1"]);
    expect(held.nextCursors).toEqual(cursors);
  });

  it("keeps a machine's loaded pages when another machine joins the list", () => {
    const cursors = { "github.com acme/api": "page-2" };
    const first = answer({ entries: [entry({ key: "3" })], nextCursors: cursors });
    const keys = new Map([[environmentId, "open"]]);
    const page = holdIssuePages([[environmentId, first]], new Map(), keys).get(environmentId)!;
    const continued = continueIssuePage(page, answer({ entries: [entry({ key: "2" })] }), cursors);
    const peer = "env-2" as EnvironmentId;
    const held = holdIssuePages(
      [
        [environmentId, first],
        [peer, answer({})],
      ],
      new Map([[environmentId, continued]]),
      new Map([...keys, [peer, "open"]]),
    ).get(environmentId)!;
    expect(held.entries.map((issue) => issue.key)).toEqual(["3", "2"]);
  });

  it("reads the loaded pages again, dropping a continuation ticket closed out of an open list", async () => {
    const cursors = { "github.com acme/api": "page-2" };
    const firstPage = [entry({ key: "4" }), entry({ key: "3" })];
    const continued = continueIssuePage(
      hold(answer({ entries: firstPage, nextCursors: cursors })),
      answer({ entries: [entry({ key: "2" }), entry({ key: "1" })] }),
      cursors,
    );
    // Closing #2 leaves the open first page as it was.
    const refreshed = answer({ entries: firstPage, nextCursors: cursors });
    const held = holdIssuePages(
      [[environmentId, refreshed]],
      new Map([[environmentId, continued]]),
    ).get(environmentId)!;
    expect(held.rereading).toBe(refreshed);
    const asked: unknown[] = [];
    const reread = await rereadIssuePage({ ...held, rereading: refreshed }, async (next) => {
      asked.push(next);
      return answer({ entries: [entry({ key: "1" })] });
    });
    expect(asked).toEqual([cursors]);
    expect(reread.entries.map((issue) => issue.key)).toEqual(["4", "3", "1"]);
    expect(reread.nextCursors).toEqual({});
    expect(
      holdIssuePages([[environmentId, refreshed]], new Map([[environmentId, reread]])).get(
        environmentId,
      ),
    ).toBe(reread);
  });
});

describe("issueFilterScopes", () => {
  const tracker = (overrides: Partial<IssueTrackerSummary>): IssueTrackerSummary =>
    ({
      tracker: "linear",
      host: "linear.app",
      projectCount: 1,
      capabilities: { labels: true, assignees: true },
      configured: true,
      detail: null,
      ...overrides,
    }) as IssueTrackerSummary;
  const linearRow = entry({
    key: "ENG-1",
    tracker: "linear" as IssueTrackerKind,
    host: "linear.app",
    scope: "ENG",
  });

  it("offers a bound standalone tracker's scope, named by the rows it listed", () => {
    const held = new Map([
      [
        environmentId,
        hold(
          answer({
            trackers: [tracker({})],
            entries: [linearRow, { ...linearRow, key: "ENG-2" }],
          }),
        ),
      ],
    ]);
    expect(issueFilterScopes(held, [])).toEqual([
      {
        environmentId,
        input: { projectId: api, tracker: "linear", host: "linear.app", scope: "ENG" },
      },
    ]);
  });
});

describe("groupIssues", () => {
  const github = {
    tracker: "github",
    host: "github.com",
    projectCount: 1,
    capabilities: { labels: true, assignees: true },
    configured: true,
    detail: null,
  } as IssueTrackerSummary;

  it("lists an issue once when two environments hold the same repository", () => {
    const page = answer({
      trackers: [github],
      entries: [entry({ key: "1" }), entry({ key: "2" })],
    });
    const held = holdIssuePages(
      [
        [environmentId, page],
        [
          "env-2" as EnvironmentId,
          answer({
            ...page,
            entries: page.entries.map((row) => ({ ...row, projectId: "other" as ProjectId })),
          }),
        ],
      ],
      new Map(),
    );
    const [group] = groupIssues(held, "", []);
    expect(group!.rows.map((row) => row.displayKey)).toEqual(["#1", "#2"]);
  });

  it("takes from a saved list only what no other environment has answered", () => {
    const own = { scope: "acme/own", url: "https://github.com/acme/own/issues/5" };
    const saved = {
      ...answer({
        trackers: [github],
        entries: [
          entry({ key: "1", title: "Old title" }),
          entry({ key: "2", title: "Closed since" }),
          entry({ key: "5", ...own }),
        ],
      }),
      saved: true,
    };
    const { projectId, tracker, host, scope } = entry({ key: "1" });
    const fresh = answer({
      trackers: [github],
      entries: [entry({ key: "1" })],
      scopes: [{ projectId, tracker, host, scope }],
    });
    const answers = [
      [environmentId, saved],
      ["env-2" as EnvironmentId, fresh],
    ] as const;
    const held = holdIssuePages(answers, new Map());
    const [group] = groupIssues(held, "", []);
    expect(group!.rows.map((row) => row.title)).toEqual(["Issue 5", "Issue 1"]);
    expect(issueFilterScopes(held, []).map((offered) => offered.input.scope)).toEqual([scope]);
  });
});
