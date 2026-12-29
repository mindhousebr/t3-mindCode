import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  MIND_KANBAN_HOST,
  kanbanStageByName,
  type IssueBoard,
  type IssueState,
  type IssueListInput,
} from "@t3tools/contracts/issue";
import { msg, type M } from "gt-i18n";
import type {
  IssueListCursors,
  IssueListEntry,
  IssueListProjectError,
  IssueListResult,
  IssueListSort,
  IssueScopeRef,
  IssueTrackerSummary,
} from "@t3tools/contracts/issue";
import type { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";

import { splitsSurrogatePair } from "@t3tools/shared/assistantCitations";
import { pullRequestFilterProjects } from "./pullRequestProjectFilter.ts";
import { mergeIssueListPage } from "./state/issues.ts";
import { sourceControlClients } from "./sourceControlClients.ts";
import type { EnvironmentProject } from "./state/shell.ts";

export interface EnvironmentIssueEntry extends IssueListEntry {
  readonly environmentId: EnvironmentId;
}

export const MIND_KANBAN_NAME = "Kanban da Mind";

export function kanbanListInput(query: string): IssueListInput {
  const text = issueSearchQuery(query).replace(/^MIN-0*(\d+)$/iu, "#$1");
  return {
    host: MIND_KANBAN_HOST,
    state: "all",
    involvement: "all",
    limit: 200,
    ...(text ? { query: text } : {}),
  };
}

/** Rows from every environment that answered, with any continuation pages laid over them. */
export interface HeldIssuePage {
  /** Which listing (its filters) the pages belong to; another listing starts over. */
  readonly list: string;
  readonly answer: IssueListResult;
  readonly entries: ReadonlyArray<IssueListEntry>;
  readonly errors: ReadonlyArray<IssueListProjectError>;
  /** What continuations reported, each beside the cursors it was asked to carry on. */
  readonly moreErrors: ReadonlyArray<{
    readonly asked: ReadonlyArray<string>;
    readonly errors: ReadonlyArray<IssueListProjectError>;
  }>;
  readonly nextCursors: IssueListCursors;
  /** Why the last "Load more" failed, until a retry succeeds or a new first page arrives. */
  readonly moreFailure: string | null;
  /** Why "Load more" last failed for each cursor it asked for, so only that tracker says so. */
  readonly moreFailures: Readonly<Record<string, string>>;
  /** The last "Load more" failed, whole or for a scope that keeps its cursor: only a retry asks again. */
  readonly moreFailed: boolean;
  /** How many pages "Load more" laid over the first page, per cursor. */
  readonly depth: Readonly<Record<string, number>>;
  /** A newer first page these rows are being read again under. */
  readonly rereading: IssueListResult | null;
}

export function issueTrackerKey(tracker: Pick<IssueTrackerSummary, "tracker" | "host">): string {
  return `${tracker.tracker} ${tracker.host.toLowerCase()}`;
}

function freshIssuePage(answer: IssueListResult, list: string): HeldIssuePage {
  return {
    list,
    answer,
    entries: answer.entries,
    errors: answer.errors,
    moreErrors: [],
    nextCursors: answer.nextCursors,
    moreFailure: null,
    moreFailures: {},
    moreFailed: false,
    depth: {},
    rereading: null,
  };
}

type IssueListKeys = string | ReadonlyMap<EnvironmentId, string>;

/**
 * Continuations are laid over the first page they continue. A new first page of the same list
 * (`list` names its filters) keeps showing the pages held, marked `rereading`, until
 * `rereadIssuePage` has read as deep again under it; another list starts over.
 */
export function holdIssuePages(
  answers: ReadonlyArray<readonly [EnvironmentId, IssueListResult]>,
  pages: ReadonlyMap<EnvironmentId, HeldIssuePage>,
  keys: IssueListKeys = "",
): ReadonlyMap<EnvironmentId, HeldIssuePage> {
  const next = new Map<EnvironmentId, HeldIssuePage>();
  for (const [environmentId, answer] of answers) {
    const list = typeof keys === "string" ? keys : (keys.get(environmentId) ?? "");
    const previous = pages.get(environmentId);
    next.set(
      environmentId,
      previous?.list !== list
        ? freshIssuePage(answer, list)
        : previous.answer === answer
          ? previous
          : Object.keys(previous.depth).length > 0
            ? { ...previous, rereading: answer }
            : freshIssuePage(answer, list),
    );
  }
  return next;
}

/** Applies settled continuations against the first pages available at the time of the write. */
export function applyIssueContinuations(
  pages: ReadonlyMap<EnvironmentId, HeldIssuePage>,
  answers: ReadonlyArray<readonly [EnvironmentId, IssueListResult]>,
  keys: IssueListKeys,
  continuations: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly page: HeldIssuePage;
    readonly result: IssueListResult | { readonly failure: string };
    readonly cursors?: IssueListCursors;
  }>,
): ReadonlyMap<EnvironmentId, HeldIssuePage> {
  const held = holdIssuePages(answers, pages, keys);
  let updated: Map<EnvironmentId, HeldIssuePage> | undefined;
  for (const { environmentId, page, result, cursors } of continuations) {
    const current = held.get(environmentId);
    if (
      current?.list === page.list &&
      current.answer === page.answer &&
      current.rereading === null &&
      current.nextCursors === page.nextCursors
    ) {
      updated ??= new Map(pages);
      updated.set(environmentId, continueIssuePage(current, result, cursors));
    } else if (
      current?.list === page.list &&
      current.answer !== page.answer &&
      current.rereading === null &&
      !("failure" in result)
    ) {
      // A refresh replaced the first page before "Load more" answered: keep the page under the
      // first page it continued, so `holdIssuePages` reads as deep again under the new one.
      updated ??= new Map(pages);
      updated.set(environmentId, continueIssuePage(page, result, cursors));
    }
  }
  return updated ?? pages;
}

/** Reads the pages "Load more" had reached again under the newer first page, so they show what changed. */
export async function rereadIssuePage(
  page: HeldIssuePage & { readonly rereading: IssueListResult },
  load: (cursors: IssueListCursors) => Promise<IssueListResult | { readonly failure: string }>,
): Promise<HeldIssuePage> {
  let next = freshIssuePage(page.rereading, page.list);
  for (;;) {
    const asked = Object.fromEntries(
      Object.entries(next.nextCursors).filter(
        ([key]) => (next.depth[key] ?? 0) < (page.depth[key] ?? 0),
      ),
    );
    if (Object.keys(asked).length === 0) return next;
    next = continueIssuePage(next, await load(asked), asked);
    if (next.moreFailure !== null) return next;
  }
}

/**
 * Starts one reread per newer first page an environment shows. Only the reread of the first page
 * it shows last is committed, so an older one that answers later cannot overwrite it.
 */
export function createIssuePageRereader() {
  const latest = new Map<EnvironmentId, IssueListResult>();
  return (
    held: ReadonlyMap<EnvironmentId, HeldIssuePage>,
    load: (
      environmentId: EnvironmentId,
      cursors: IssueListCursors,
    ) => Promise<IssueListResult | { readonly failure: string }>,
    commit: (environmentId: EnvironmentId, page: HeldIssuePage) => void,
  ) => {
    for (const [environmentId, page] of held) {
      const rereading = page.rereading;
      if (rereading === null) latest.delete(environmentId);
      if (rereading === null || latest.get(environmentId) === rereading) continue;
      latest.set(environmentId, rereading);
      void rereadIssuePage({ ...page, rereading }, (cursors) => load(environmentId, cursors)).then(
        (next) => {
          if (latest.get(environmentId) === rereading) commit(environmentId, next);
        },
      );
    }
  };
}

/** The cursors of one tracker host, so its "Load more" leaves the other trackers where they are. */
export function issueCursorsForHost(cursors: IssueListCursors, host: string): IssueListCursors {
  return Object.fromEntries(Object.entries(cursors).filter(([key]) => key.startsWith(`${host} `)));
}

export function issueMoreFailureForHost(page: HeldIssuePage, host: string): string | null {
  return Object.entries(issueCursorsForHost(page.moreFailures, host))[0]?.[1] ?? null;
}

/**
 * Lays the next page over the rows held; a failure keeps them and says why. `asked` is the
 * cursors the page was asked to carry on: only those move, and what an earlier continuation
 * reported for any of them is replaced, so a retry that works takes its error away.
 */
export function continueIssuePage(
  page: HeldIssuePage,
  next: IssueListResult | { readonly failure: string },
  asked: IssueListCursors = page.nextCursors,
): HeldIssuePage {
  if ("failure" in next) {
    const failed = Object.fromEntries(Object.keys(asked).map((key) => [key, next.failure]));
    const moreFailures = { ...page.moreFailures, ...failed };
    return { ...page, moreFailure: next.failure, moreFailures, moreFailed: true };
  }
  const moreErrors = page.moreErrors.filter((more) => !more.asked.some((key) => key in asked));
  if (next.errors.length > 0) moreErrors.push({ asked: Object.keys(asked), errors: next.errors });
  return {
    list: page.list,
    answer: page.answer,
    entries: mergeIssueListPage(page.entries, next.entries),
    errors: [...page.answer.errors, ...moreErrors.flatMap((more) => more.errors)],
    moreErrors,
    nextCursors: {
      ...Object.fromEntries(Object.entries(page.nextCursors).filter(([key]) => !(key in asked))),
      ...next.nextCursors,
    },
    moreFailure: null,
    moreFailures: Object.fromEntries(
      Object.entries(page.moreFailures).filter(([key]) => !(key in asked)),
    ),
    // A scope that failed keeps its cursor, so the page failed even though the request answered.
    moreFailed: next.errors.length > 0,
    depth: {
      ...page.depth,
      ...Object.fromEntries(Object.keys(asked).map((key) => [key, (page.depth[key] ?? 0) + 1])),
    },
    rereading: page.rereading,
  };
}

/** Newest first by the date the trackers were asked to sort on, so merged rows keep that order. */
export function issueOrder(sort: IssueListSort) {
  const date = (issue: IssueListEntry) =>
    Date.parse(sort === "created" ? issue.createdAt : issue.updatedAt);
  return (left: IssueListEntry, right: IssueListEntry) => date(right) - date(left);
}

const issueScopeKey = ({ host, scope }: Pick<IssueScopeRef, "host" | "scope">) =>
  `${host} ${scope}`.toLowerCase();

// A host-filtered listing still advertises all trackers for the ordinary Issues picker.
export function kanbanPages(held: ReadonlyMap<EnvironmentId, HeldIssuePage>) {
  return new Map(
    [...held].map(
      ([id, page]) =>
        [
          id,
          {
            ...page,
            answer: {
              ...page.answer,
              trackers: page.answer.trackers.filter((tracker) => tracker.tracker === "kanban"),
            },
          },
        ] as const,
    ),
  );
}

type KanbanColumn = IssueBoard["columns"][number] & {
  readonly cards: EnvironmentIssueEntry[];
};

export function kanbanBoards(
  held: ReadonlyMap<EnvironmentId, HeldIssuePage>,
  rows: ReadonlyArray<EnvironmentIssueEntry>,
  scopeId: string | undefined,
  resolve: M,
  legacy?: { scope: string; states: readonly IssueState[] } | null,
  mine = false,
) {
  const boards = new Map<
    string,
    {
      name: string;
      target: IssueScopeRef & { environmentId: EnvironmentId };
      ordered: boolean;
      saved: boolean;
      viewer?: string | undefined;
      columns: Map<string, KanbanColumn>;
    }
  >();
  for (const [environmentId, { answer }] of held) {
    for (const { tracker, scope, board, projectId, host } of answer.scopes ?? []) {
      if (
        tracker !== "kanban" ||
        (boards.has(scope) && ("saved" in answer || !boards.get(scope)?.saved))
      )
        continue;
      boards.set(scope, {
        name: board?.name ?? scope,
        target: { environmentId, tracker, scope, projectId, host },
        ordered: !!board,
        saved: "saved" in answer,
        viewer: board?.viewer,
        columns: new Map(
          (board?.columns ?? []).map((column) => [column.id, { ...column, cards: [] }]),
        ),
      });
    }
  }
  for (const row of rows) {
    if (row.tracker !== "kanban") continue;
    // Earlier servers only supply state names and rows, without the empty columns.
    const board = boards.get(row.scope) ?? {
      name: row.scopeName ?? row.projectTitle,
      target: {
        environmentId: row.environmentId,
        tracker: row.tracker,
        scope: row.scope,
        host: row.host,
        projectId: row.projectId,
      },
      ordered: !!row.boardCard,
      saved: false,
      columns: new Map<string, KanbanColumn>(),
    };
    if (!board.ordered) board.name = row.scopeName ?? row.projectTitle;
    boards.set(row.scope, board);
    const id = row.boardCard?.columnId ?? row.state.name;
    const column: KanbanColumn = board.columns.get(id) ?? {
      id,
      name: row.state.name,
      stage: row.state.category === "closed" ? "done" : kanbanStageByName(row.state.name),
      count: 0,
      cards: [],
    };
    column.cards.push(row);
    board.columns.set(id, column);
  }
  const active = legacy && boards.get(legacy.scope);
  if (active && !active.ordered) {
    for (const state of legacy.states) {
      if (!active.columns.has(state.name))
        active.columns.set(state.name, {
          id: state.name,
          name: state.name,
          stage: state.category === "closed" ? "done" : kanbanStageByName(state.name),
          cards: [],
          count: 0,
        });
    }
  }
  const order = ["todo", "doing", "review", "other", "done"];
  // Rows alone do not say where a column sits, so these two take their place after testing.
  const release = ["Para produção", "Validar em produção"];
  const inOrder = (
    scope: string,
    board: { ordered: boolean; columns: Map<string, KanbanColumn> },
  ) => {
    const columns = [...board.columns.values()];
    if (board.ordered) return columns;
    const names = scope === legacy?.scope ? legacy.states.map((state) => state.name) : [];
    if (columns.every((column) => names.includes(column.name)))
      return columns.sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name));
    return columns.sort(
      (a, b) =>
        order.indexOf(a.stage) - order.indexOf(b.stage) ||
        release.indexOf(a.name) - release.indexOf(b.name),
    );
  };
  const canFilterMine = [...boards.values()].some((board) => board.viewer);
  const filtering = mine && canFilterMine;
  const projects = [...boards]
    .map(([scope, board]) => ({
      scope,
      target: board.target,
      ordered: board.ordered,
      name: board.name,
      columns: inOrder(scope, board).map((column) => {
        const total = Math.max(column.count, column.cards.length);
        // A board naming no account holds nothing of ours while the filter is on.
        const cards = (
          filtering
            ? column.cards.filter((card) =>
                card.assignees.some(({ login }) => login === board.viewer),
              )
            : column.cards
        ).sort((a, b) => (a.boardCard?.position ?? 0) - (b.boardCard?.position ?? 0));
        // The server's total counts everyone's cards, so a filtered column counts what it shows.
        return { ...column, total, count: filtering ? cards.length : total, cards };
      }),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const stages = (
    [
      ["todo", resolve(msg("To do"))],
      ["doing", resolve(msg("In progress"))],
      ["review", resolve(msg("In testing"))],
      ["other", resolve(msg("Other stages"))],
      ["done", resolve(msg("Done"))],
    ] as const
  ).map(([id, name]) => {
    const columns = projects.flatMap((project) =>
      project.columns.filter((column) => column.stage === id),
    );
    return {
      id,
      name,
      stage: id,
      count: columns.reduce((count, column) => count + column.count, 0),
      total: columns.reduce((total, column) => total + column.total, 0),
      cards: columns.flatMap((column) => column.cards),
    };
  });
  const overview = {
    name: resolve(msg("All projects")),
    scope: "",
    columns: stages.filter(
      (column) => (column.id !== "other" && column.id !== "doing") || column.total > 0,
    ),
  };
  const choices = [overview, ...projects];
  const current = choices.find((board) => board.scope === scopeId) ?? overview;
  return { choices, current, projects, canFilterMine };
}

export type KanbanProject = ReturnType<typeof kanbanBoards>["projects"][number];

export function kanbanDestination(
  project: KanbanProject,
  source: EnvironmentIssueEntry,
  columnId: string,
  overview: boolean,
  anchor?: EnvironmentIssueEntry,
  after = false,
) {
  if (project.scope !== source.scope) return null;
  const local = anchor?.scope === source.scope ? anchor : undefined;
  const destinations = project.columns.filter((column) =>
    overview ? column.stage === columnId : column.id === columnId,
  );
  const column =
    destinations.find((entry) => entry.id === (local?.boardCard?.columnId ?? local?.state.name)) ??
    (destinations.length === 1 ? destinations[0] : undefined);
  if (!column) return null;
  const same = column.id === (source.boardCard?.columnId ?? source.state.name);
  if (!project.ordered || !source.boardCard) return same ? null : { state: column.name };
  if (local?.url === source.url) return null;
  const from = source.boardCard.position;
  const index = local?.boardCard?.position;
  if (index === undefined && same) return null;
  // Mind removes the moving card before inserting it at the requested index.
  const position =
    index === undefined ? undefined : index + Number(after) - Number(same && from < index);
  if (same && position === from) return null;
  return {
    state: column.name,
    columnId: column.id,
    ...(position === undefined ? {} : { position }),
  };
}

export function kanbanMobileList(
  held: ReadonlyMap<EnvironmentId, HeldIssuePage>,
  rows: ReadonlyArray<EnvironmentIssueEntry>,
  scope: string,
  stage: string | null,
  resolve: M,
) {
  const { projects, choices, current } = kanbanBoards(held, rows, scope, resolve);
  const activeColumn = current.columns.find((column) => column.id === stage);
  const project = projects.find((item) => item.scope === current.scope);
  return {
    choices,
    current,
    project,
    activeColumn,
    entries: activeColumn?.cards ?? current.columns.flatMap((column) => column.cards),
  };
}

export function kanbanNewCard(project: KanbanProject, title: string, columnId?: string, body = "") {
  const { environmentId, ...target } = project.target;
  return {
    environmentId,
    input: {
      ...target,
      title: title.trim(),
      body,
      labels: [],
      assignees: [],
      ...(project.ordered && columnId ? { columnId } : {}),
    },
  };
}

export function groupIssues(
  held: ReadonlyMap<EnvironmentId, HeldIssuePage>,
  query: string,
  projects: ReadonlyArray<EnvironmentProject>,
  sort: IssueListSort = "updated",
) {
  const byTracker = new Map<
    string,
    {
      tracker: IssueTrackerSummary;
      rows: EnvironmentIssueEntry[];
      errors: Array<{ projectTitle: string; message: string; environmentId: EnvironmentId }>;
      more: EnvironmentId[];
    }
  >();
  const listed = new Set<string>();
  // A saved list can be weeks old, so it adds nothing to a scope that another environment answered.
  const answered = new Set(
    [...held.values()].flatMap(({ answer }) =>
      "saved" in answer ? [] : (answer.scopes ?? answer.entries).map(issueScopeKey),
    ),
  );
  const reported = new Map<string, EnvironmentId>();
  const needle = query.toLowerCase();
  for (const [environmentId, page] of held) {
    for (const tracker of page.answer.trackers) {
      const key = issueTrackerKey(tracker);
      if (!byTracker.has(key)) byTracker.set(key, { tracker, rows: [], errors: [], more: [] });
      const group = byTracker.get(key)!;
      if (!group.tracker.configured && tracker.configured) group.tracker = tracker;
      if (Object.keys(page.nextCursors).some((c) => c.startsWith(`${tracker.host} `)))
        group.more.push(environmentId);
    }
    for (const entry of page.entries) {
      const key = issueTrackerKey(entry);
      const group = byTracker.get(key);
      if (!group || ("saved" in page.answer && answered.has(issueScopeKey(entry)))) continue;
      // A tracker that cannot search is narrowed here instead.
      if (
        needle.length > 0 &&
        group.tracker.capabilities?.search !== true &&
        !entry.title.toLowerCase().includes(needle) &&
        !entry.displayKey.toLowerCase().includes(needle)
      )
        continue;
      // Environments holding the same repository answer the same issue; the first one keeps it.
      if (listed.has(entry.url)) continue;
      listed.add(entry.url);
      group.rows.push({ ...entry, environmentId });
    }
    for (const error of page.errors) {
      const project = projects.find(
        (p) => p.environmentId === environmentId && p.id === error.projectId,
      );
      const kind = project?.repositoryIdentity?.provider as SourceControlProviderKind | undefined;
      const host = kind
        ? sourceControlClients.changeRequestHost(project?.repositoryIdentity, kind)
        : null;
      const group =
        (host ? byTracker.get(`${kind} ${host.toLowerCase()}`) : undefined) ??
        [...byTracker.values()][0];
      const repository = project?.repositoryIdentity?.canonicalKey ?? error.projectTitle;
      const reportedKey = `${repository}\n${error.message}`;
      const reportedBy = reported.get(reportedKey) ?? environmentId;
      // One environment can fail a repository's scopes separately (a fork and its upstream).
      if (!group || reportedBy !== environmentId) continue;
      reported.set(reportedKey, environmentId);
      group.errors.push({ ...error, environmentId });
    }
  }
  for (const group of byTracker.values()) group.rows.sort(issueOrder(sort));
  return [...byTracker.values()].sort((a, b) =>
    issueTrackerKey(a.tracker).localeCompare(issueTrackerKey(b.tracker)),
  );
}

/** The scopes whose labels and people a list filter offers, each reached through one project. */
export function issueFilterScopes(
  held: ReadonlyMap<EnvironmentId, HeldIssuePage>,
  projects: ReadonlyArray<EnvironmentProject>,
) {
  const scopes: Array<{ readonly environmentId: EnvironmentId; readonly input: IssueScopeRef }> =
    [];
  // A repository's scope is the same scope on every server. A bound tracker's scope is not: two
  // accounts, or two servers, may both have an ENG team, so those are deduplicated per server only.
  const fromRepository = new Set<IssueScopeRef>();
  for (const [environmentId, page] of held) {
    // Offering a saved scope would ask its tracker before the list has answered.
    if ("saved" in page.answer) continue;
    for (const project of projects) {
      if (project.environmentId !== environmentId) continue;
      for (const { tracker: kind, host, scope } of sourceControlClients.issueBindings(
        project.repositoryIdentity,
      )) {
        const tracker = page.answer.trackers.find(
          (t) => String(t.tracker) === kind && t.host.toLowerCase() === host.toLowerCase(),
        );
        if (!tracker?.configured || tracker.capabilities === null) continue;
        if (
          scopes.some(
            (s) => s.input.scope.toLowerCase() === scope.toLowerCase() && s.input.host === host,
          )
        )
          continue;
        const input = { projectId: project.id, tracker: tracker.tracker, host, scope };
        fromRepository.add(input);
        scopes.push({ environmentId, input });
      }
    }
    // A tracker bound in settings (a Linear team) is no repository's; the answer names its scope,
    // matched or not. Older servers do not, so their rows stand in.
    const covered: ReadonlyArray<IssueScopeRef> =
      page.answer.scopes ??
      page.entries.map(({ projectId, tracker, host, scope }) => ({
        projectId,
        tracker,
        host,
        scope,
      }));
    for (const input of covered) {
      const host = input.host?.toLowerCase();
      const tracker = page.answer.trackers.find(
        (t) => t.tracker === input.tracker && t.host.toLowerCase() === host,
      );
      if (!tracker?.configured) continue;
      if (!tracker.capabilities?.labels && !tracker.capabilities?.assignees) continue;
      // An answer names each scope once per account; rows standing in for one repeat.
      if (
        scopes.some(
          (s) =>
            (fromRepository.has(s.input) ||
              (page.answer.scopes === undefined && s.environmentId === environmentId)) &&
            s.input.scope.toLowerCase() === input.scope.toLowerCase() &&
            s.input.host?.toLowerCase() === host,
        )
      )
        continue;
      scopes.push({ environmentId, input });
    }
  }
  return scopes;
}

/** The issue list's label and assignee filters, shared by the list and its filter pickers. */
export interface IssueListFilters {
  readonly labels: ReadonlyArray<string>;
  /** Kept with the name the picker showed, so the chip can say who without the candidates. */
  readonly assignee: { readonly login: string; readonly name: string | null } | null;
}

/** The picks the listed scopes no longer offer, which a picker still lists so they can be removed. */
export function unofferedIssueFilters(
  filters: IssueListFilters,
  offered: {
    readonly labels: ReadonlyArray<{ readonly name: string }>;
    readonly assignees: ReadonlyArray<{ readonly login: string }>;
  },
): IssueListFilters {
  const login = filters.assignee?.login;
  return {
    labels: filters.labels.filter((name) => !offered.labels.some((label) => label.name === name)),
    assignee: offered.assignees.some((actor) => actor.login === login) ? null : filters.assignee,
  };
}

/** A single project selected in an issue list's project filter. */
export interface IssueProjectFilter {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

type IssueFilterProject = Parameters<typeof pullRequestFilterProjects>[0][number];

export function issueProjectChoiceKey(environmentId: EnvironmentId, projectId: ProjectId): string {
  return JSON.stringify([environmentId, projectId]);
}

/**
 * One choice per project on an issues-capable environment: projects on one repository can read
 * different Linear or Jira bindings, and scratch projects stay since Settings can bind one.
 */
export function issueProjectChoices<Project extends IssueFilterProject>(
  projects: ReadonlyArray<Project>,
  input: {
    readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
    readonly servesIssues: (environmentId: EnvironmentId) => boolean;
    readonly selected?: IssueProjectFilter | null | undefined;
  },
) {
  const isSelected = (project: Project) =>
    project.id === input.selected?.projectId &&
    project.environmentId === input.selected?.environmentId;
  return pullRequestFilterProjects(
    projects
      .filter((project) => input.servesIssues(project.environmentId) || isSelected(project))
      .map((project) => ({ ...project, repositoryIdentity: null })),
    input.environmentLabels,
  );
}

/** A pasted wall of text searches by its start rather than failing the server's 200-unit limit. */
export function issueSearchQuery(typed: string): string {
  const trimmed = typed.trim();
  return trimmed.slice(0, splitsSurrogatePair(trimmed, 200) ? 199 : 200).trim();
}
