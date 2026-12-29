/**
 * Mind's Kanban as an issue tracker. A scope is a project id and an issue key the card's number,
 * unique within its project; a card's own id, which its URL carries, is accepted for the number.
 * Columns are the states, and those in the `done` stage are closed.
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { KanbanCardFields, kanbanStageByName } from "@t3tools/contracts/issue";
import type {
  IssueActor,
  IssueCapabilities,
  IssueComment,
  IssueState,
  StandaloneIssueTrackerDescriptor,
} from "@t3tools/contracts/issue";
import type {
  StandaloneIssueTrackerApi,
  TrackerIssueSummary,
} from "@t3tools/source-control-core/server/IssueTracker";

import * as KanbanApi from "./KanbanApi.ts";

const DESCRIPTOR: StandaloneIssueTrackerDescriptor = {
  tracker: KanbanApi.KIND,
  displayName: "Kanban da Mind",
  host: KanbanApi.HOST,
  scopeNoun: "project",
  credential: { label: "API token", helpUrl: KanbanApi.ORIGIN },
};

const CAPABILITIES: IssueCapabilities = {
  create: true,
  // The body also shows subtasks, checklist and dates; saving it back would write them into the
  // description.
  edit: false,
  comment: true,
  labels: true,
  assignees: true,
  reactions: false,
  templates: false,
  linkedPullRequests: false,
  events: false,
  search: true,
};

const decodeFields = Schema.decodeUnknownOption(KanbanCardFields);
function cardDetail(board: KanbanApi.KanbanBoard, card: KanbanApi.KanbanCard) {
  const fields = decodeFields({
    title: card.title,
    description: card.description ?? "",
    priority: card.priority ?? "normal",
    due: card.due ?? null,
    label: card.label ?? null,
    subtasks: (card.subtasks ?? []).map((item) => ({ ...item, done: item.done === true })),
    checklist: (card.checklist ?? []).map((item) => ({ ...item, done: item.done === true })),
  });
  if (Option.isNone(fields)) return undefined;
  return {
    fields: fields.value,
    files: (card.files ?? []).flatMap((file) => (file.name ? [file.name] : [])),
    activity: (board.history ?? []).flatMap((row) => {
      const at = iso(row.at);
      return row.cardId === card.id && at && row.detail && row.action !== "cards_create"
        ? [{ at, actor: row.actor?.name ?? "", detail: row.detail }]
        : [];
    }),
  };
}

const COMMENTS_PAGE = 50;
const EPOCH = "1970-01-01T00:00:00.000Z";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

/** `https://task.mindhouse.com.br/projetos/<project id>/cartoes/<card id>`. */
export function parseKanbanCardUrl(url: URL) {
  if (url.origin !== KanbanApi.ORIGIN) return null;
  const [, projects, scope, cards, key] = url.pathname.split("/");
  if (projects !== "projetos" || cards !== "cartoes") return null;
  if (scope === undefined || key === undefined || !UUID.test(scope) || !UUID.test(key)) return null;
  return { host: KanbanApi.HOST, workspace: KanbanApi.HOST, scope, key };
}

const normalize = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ").trim();

const stageOf = (column: KanbanApi.KanbanColumn) =>
  column.overviewStage || kanbanStageByName(column.name);

const toState = (column: KanbanApi.KanbanColumn): IssueState => ({
  category: stageOf(column) === "done" ? "closed" : "open",
  name: column.name.trim() || column.id,
});

const loginOf = (member: KanbanApi.KanbanMember) =>
  member.handle?.trim() || member.name.trim() || member.id;

const toMember = (member: KanbanApi.KanbanMember): IssueActor => ({
  login: loginOf(member),
  name: member.name.trim() || null,
  avatarUrl: null,
});

function toActor(actor: KanbanApi.KanbanActor | null | undefined): IssueActor | null {
  const name = actor?.name?.trim();
  if (!name) return null;
  return {
    ...(actor?.type === "integration" ? { isBot: true } : {}),
    login: name,
    name,
    avatarUrl: null,
  };
}

const iso = (value: string | null | undefined): string | null =>
  value == null
    ? null
    : Option.match(DateTime.make(value), { onNone: () => null, onSome: DateTime.formatIso });

const cardUrl = (projectId: string, cardId: string) =>
  `${KanbanApi.ORIGIN}/projetos/${projectId}/cartoes/${cardId}`;

interface Placed {
  readonly card: KanbanApi.KanbanCard;
  readonly column: KanbanApi.KanbanColumn;
  readonly position: number;
}

const cardsOf = (board: KanbanApi.KanbanBoard): Placed[] =>
  board.columns.flatMap((column) =>
    (column.cards ?? []).map((card, position) => ({ card, column, position })),
  );

function findCard(board: KanbanApi.KanbanBoard, key: string): Placed | undefined {
  const wanted = key.trim().replace(/^#/u, "").toLowerCase();
  return cardsOf(board).find(
    ({ card }) => String(card.number) === wanted || card.id.toLowerCase() === wanted,
  );
}

/** When each card last changed and last moved: the card itself only keeps its creation. */
function cardDates(board: KanbanApi.KanbanBoard) {
  const changed = new Map<string, string>();
  const moved = new Map<string, string>();
  for (const row of board.history ?? []) {
    const at = iso(row.at);
    if (row.cardId == null || at === null) continue;
    if (at > (changed.get(row.cardId) ?? "")) changed.set(row.cardId, at);
    if (row.action === "cards_move" && at > (moved.get(row.cardId) ?? "")) {
      moved.set(row.cardId, at);
    }
  }
  return { changed, moved };
}

const membersById = (board: KanbanApi.KanbanBoard) =>
  new Map((board.members ?? []).map((member) => [member.id, member]));

/** Reads the board's history and members once for however many cards it summarizes. */
function summarizer(board: KanbanApi.KanbanBoard) {
  const { changed, moved } = cardDates(board);
  const members = membersById(board);
  const scopeName = board.name.trim();
  return ({ card, column }: Pick<Placed, "card" | "column">): TrackerIssueSummary => {
    const state = toState(column);
    const comments = card.comments ?? [];
    const createdAt = iso(card.createdAt) ?? changed.get(card.id) ?? EPOCH;
    const updatedAt = [
      createdAt,
      changed.get(card.id) ?? "",
      ...comments.map((comment) => iso(comment.at) ?? ""),
    ].reduce((latest, at) => (at > latest ? at : latest));
    return {
      ...(scopeName ? { scopeName } : {}),
      key: String(card.number),
      displayKey: `#${card.number}`,
      title: card.title.trim() || `#${card.number}`,
      url: cardUrl(board.id, card.id),
      author: toActor(card.creator),
      state,
      createdAt,
      updatedAt,
      closedAt: state.category === "closed" ? (moved.get(card.id) ?? null) : null,
      assignees: (card.assignees ?? []).flatMap((id) => {
        const member = members.get(id);
        return member === undefined ? [] : [toMember(member)];
      }),
      labels: (card.tags ?? []).flatMap((tag) =>
        tag.trim() ? [{ name: tag.trim(), color: null }] : [],
      ),
      commentCount: comments.length,
    };
  };
}

/** The description, then everything else on the card that says what the work is. */
function toBody(board: KanbanApi.KanbanBoard, card: KanbanApi.KanbanCard): string {
  const members = membersById(board);
  const facts = [
    ["Prioridade", card.priority],
    ["Prazo", card.due],
    ["Categoria", card.label],
  ].flatMap(([name, value]) => (value ? [`- **${name}:** ${value}`] : []));
  const box = (done: boolean | null | undefined) => (done === true ? "[x]" : "[ ]");
  const subtasks = (card.subtasks ?? []).map((subtask) => {
    const member = subtask.assigneeId == null ? undefined : members.get(subtask.assigneeId);
    const notes = [
      ...(member === undefined ? [] : [member.name]),
      ...(subtask.due ? [`prazo ${subtask.due}`] : []),
    ];
    return `- ${box(subtask.done)} ${subtask.title}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`;
  });
  const checklist = (card.checklist ?? []).map((item) => `- ${box(item.done)} ${item.text}`);
  const files = (card.files ?? []).flatMap((file) => (file.name ? [`- ${file.name}`] : []));
  const section = (title: string, lines: ReadonlyArray<string>) =>
    lines.length === 0 ? [] : [`## ${title}\n\n${lines.join("\n")}`];
  return [
    ...(card.description?.trim() ? [card.description] : []),
    ...section("Subtarefas", subtasks),
    ...section("Checklist", checklist),
    ...section("Detalhes do cartão", facts),
    ...section("Anexos (abra no Kanban)", files),
  ].join("\n\n");
}

/** Newest first from `start`, with where older ones carry on. */
function commentsPage(card: KanbanApi.KanbanCard, url: string, start: number) {
  const all = (card.comments ?? [])
    .map((comment, index): IssueComment => ({
      id: comment.id?.trim() || `${card.id}:${index}`,
      author: toActor(comment.actor),
      body: comment.text ?? "",
      createdAt: iso(comment.at) ?? iso(card.createdAt) ?? EPOCH,
      url,
    }))
    .toSorted((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const end = start + COMMENTS_PAGE;
  return { comments: all.slice(start, end), nextCursor: end < all.length ? String(end) : null };
}

const offsetOf = (cursor: string | undefined) =>
  cursor !== undefined && /^\d+$/u.test(cursor) ? Number(cursor) : 0;

export const make: Effect.Effect<StandaloneIssueTrackerApi, never, KanbanApi.KanbanApi> =
  Effect.gen(function* () {
    const kanban = yield* KanbanApi.KanbanApi;

    const readCard = Effect.fn("KanbanIssueTracker.readCard")(function* (
      operation: string,
      input: { readonly scope: string; readonly key: string },
    ) {
      const board = yield* kanban.board(input.scope);
      const placed = findCard(board, input.key);
      if (placed === undefined) {
        return yield* KanbanApi.fail(
          operation,
          "not-found",
          `"${board.name}" has no card ${input.key} on the Kanban.`,
        );
      }
      return { board, ...placed };
    });

    /** The ids of the members a client named by handle, name or id. */
    const memberIds = (
      operation: string,
      board: KanbanApi.KanbanBoard,
      named: ReadonlyArray<string>,
    ) =>
      Effect.forEach(named, (name) => {
        const wanted = normalize(name).replace(/^@/u, "");
        const members = board.members ?? [];
        const exact = members.filter(
          (member) => member.id === name || normalize(loginOf(member)) === wanted,
        );
        const found =
          exact.length > 0 ? exact : members.filter((member) => normalize(member.name) === wanted);
        const [member] = found;
        return member !== undefined && found.length === 1
          ? Effect.succeed(member.id)
          : Effect.fail(
              KanbanApi.fail(
                operation,
                "failed",
                found.length > 1
                  ? `Several people in this project are called "${name}". Use a handle.`
                  : `"${name}" is not a member of this Kanban project.`,
              ),
            );
      });

    const api: StandaloneIssueTrackerApi = {
      kind: KanbanApi.KIND,
      capabilities: CAPABILITIES,
      standalone: DESCRIPTOR,
      parseIssueUrl: parseKanbanCardUrl,

      probeCredential: (credential) =>
        kanban.projects(credential).pipe(
          Effect.map((projects) => ({
            // The token stands for an integration and names nobody.
            account: "integration token",
            workspace: KanbanApi.HOST,
            scopes: projects.flatMap((project) =>
              project.archived !== true && project.name.trim()
                ? [{ key: project.id, name: project.name }]
                : [],
            ),
          })),
        ),

      getViewer: () =>
        Effect.fail(
          KanbanApi.fail(
            "getViewer",
            "failed",
            "The Kanban token does not stand for a person. Filter by assignee instead.",
          ),
        ),

      listIssues: Effect.fn("KanbanIssueTracker.listIssues")(function* (input) {
        const board = yield* kanban.board(input.scope);
        const query = normalize(input.query ?? "");
        const number = /^#?(\d+)$/u.exec(query)?.[1];
        const labels = (input.labels ?? []).map(normalize);
        const assignee = input.assignee === undefined ? null : normalize(input.assignee);
        const toSummary = summarizer(board);
        const by = input.sort === "created" ? "createdAt" : "updatedAt";
        const found = cardsOf(board)
          .filter(
            ({ card }) =>
              query === "" ||
              String(card.number) === number ||
              normalize(`${card.title} ${card.description ?? ""}`).includes(query),
          )
          .map((placed) => ({
            ...toSummary(placed),
            boardCard: {
              columnId: placed.column.id,
              position: placed.position,
              ...(placed.card.priority ? { priority: placed.card.priority } : {}),
              ...(placed.card.due ? { due: placed.card.due } : {}),
            },
          }))
          .filter(
            (issue) =>
              (input.state === "all" || issue.state.category === input.state) &&
              labels.every((label) => issue.labels.some(({ name }) => normalize(name) === label)) &&
              (assignee === null ||
                issue.assignees.some(({ login }) => normalize(login) === assignee)),
          )
          .toSorted((a, b) => (a[by] < b[by] ? 1 : a[by] > b[by] ? -1 : 0));
        const start = offsetOf(input.cursor);
        const end = start + input.limit;
        const counts = new Map<string, number>();
        for (const { boardCard } of found) {
          counts.set(boardCard.columnId, (counts.get(boardCard.columnId) ?? 0) + 1);
        }
        const me = board.members?.find((member) => member.id === board.me);
        return {
          board: {
            ...(me ? { viewer: loginOf(me) } : {}),
            name: board.name.trim() || board.id,
            columns: board.columns.map((column) => ({
              id: column.id,
              name: toState(column).name,
              stage: stageOf(column),
              count: counts.get(column.id) ?? 0,
            })),
          },
          items: found.slice(start, end),
          nextCursor: end < found.length ? String(end) : null,
        };
      }),

      getIssueSummaries: Effect.fn("KanbanIssueTracker.getIssueSummaries")(function* (input) {
        const board = yield* kanban.board(input.scope);
        const toSummary = summarizer(board);
        return input.keys.flatMap((key) => {
          const placed = findCard(board, key);
          return placed === undefined ? [] : [toSummary(placed)];
        });
      }),

      getIssue: Effect.fn("KanbanIssueTracker.getIssue")(function* (input) {
        const { board, card, column, position } = yield* readCard("getIssue", input);
        const kanbanDetail = input.brief ? undefined : cardDetail(board, card);
        const summary = summarizer(board)({ card, column });
        const page = commentsPage(card, summary.url, 0);
        const states = new Map(board.columns.map((entry) => [toState(entry).name, toState(entry)]));
        return {
          ...summary,
          body: toBody(board, card),
          ...(kanbanDetail
            ? {
                kanban: {
                  ...kanbanDetail,
                  placement: { columnId: column.id, position, count: column.cards?.length ?? 0 },
                },
              }
            : {}),
          viewer: null,
          viewerPermissions: {
            setState: true,
            comment: true,
            edit: false,
            labels: true,
            assignees: true,
          },
          states: [...states.values()],
          comments: page.comments,
          commentsCursor: page.nextCursor,
          events: [],
          linkedPullRequests: [],
        };
      }),

      getComments: Effect.fn("KanbanIssueTracker.getComments")(function* (input) {
        const { board, card } = yield* readCard("getComments", input);
        return commentsPage(card, cardUrl(board.id, card.id), offsetOf(input.cursor));
      }),

      create: Effect.fn("KanbanIssueTracker.create")(function* (input) {
        const board = yield* kanban.board(input.scope);
        const column =
          input.columnId !== undefined
            ? board.columns.find((entry) => entry.id === input.columnId)
            : (board.columns.find((entry) => stageOf(entry) === "todo") ?? board.columns[0]);
        if (column === undefined) {
          return yield* KanbanApi.fail(
            "create",
            "failed",
            "The destination column is unavailable in this Kanban project.",
          );
        }
        const assignees = yield* memberIds("create", board, input.assignees);
        const created = yield* kanban.write("cards_create", board.id, {
          columnId: column.id,
          title: input.title,
          ...(input.body.trim() ? { description: input.body } : {}),
          ...(input.labels.length > 0 ? { tags: input.labels } : {}),
          ...(assignees.length > 0 ? { assignees } : {}),
        });
        if (created.id === null) {
          return yield* KanbanApi.fail(
            "create",
            "failed",
            "The card was created, but the Kanban did not say which one it is. Look for it there.",
          );
        }
        const cardId = created.id;
        // The card exists by now, so a failed read must not report the creation as failed.
        const number =
          created.number ??
          (yield* kanban.board(board.id).pipe(
            Effect.map((fresh) => findCard(fresh, cardId)?.card.number ?? null),
            Effect.orElseSucceed(() => null),
          ));
        return {
          key: number === null ? cardId : String(number),
          displayKey: number === null ? cardId : `#${number}`,
          url: cardUrl(board.id, cardId),
        };
      }),

      comment: Effect.fn("KanbanIssueTracker.comment")(function* (input) {
        const { board, card } = yield* readCard("comment", input);
        yield* kanban.write("comments_create", board.id, {
          cardId: card.id,
          text: input.body,
          mentions: [],
        });
      }),

      update: Effect.fn("KanbanIssueTracker.update")(function* (input) {
        const { board, card } = yield* readCard("update", input);
        yield* kanban.write("cards_update", board.id, {
          cardId: card.id,
          ...input.kanban,
          ...(input.labels === undefined ? {} : { tags: input.labels }),
          ...(input.assignees === undefined
            ? {}
            : { assignees: yield* memberIds("update", board, input.assignees) }),
        });
      }),

      setState: Effect.fn("KanbanIssueTracker.setState")(function* (input) {
        const { board, card, column } = yield* readCard("setState", input);
        const named = board.columns.filter(
          (entry) =>
            toState(entry).name === input.state &&
            (input.columnId === undefined || entry.id === input.columnId),
        );
        const [target] = named;
        if (target === undefined || named.length > 1) {
          return yield* KanbanApi.fail(
            "setState",
            "failed",
            target === undefined
              ? `"${board.name}" has no column "${input.state}".`
              : `Several columns are called "${input.state}". Move this card in the Kanban.`,
          );
        }
        if (target.id === column.id && input.position === undefined) return;
        yield* kanban.write("cards_move", board.id, {
          cardId: card.id,
          columnId: target.id,
          ...(input.position === undefined ? {} : { index: input.position }),
        });
      }),

      listCandidates: Effect.fn("KanbanIssueTracker.listCandidates")(function* (input) {
        const board = yield* kanban.board(input.scope);
        const query = normalize(input.query ?? "");
        const tags = new Set(
          cardsOf(board).flatMap(({ card }) => (card.tags ?? []).map((tag) => tag.trim())),
        );
        return {
          labels: [...tags]
            .filter((name) => name.length > 0)
            .toSorted((a, b) => a.localeCompare(b))
            .map((name) => ({ name, color: null, description: null })),
          assignees: (board.members ?? [])
            .filter((member) => normalize(`${loginOf(member)} ${member.name}`).includes(query))
            .map((member) => ({ ...toMember(member), id: member.id })),
          truncated: false,
        };
      }),
    };
    return api;
  });
