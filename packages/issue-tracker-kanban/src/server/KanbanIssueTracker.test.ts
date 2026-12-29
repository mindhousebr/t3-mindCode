import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import type { StandaloneIssueTrackerApi } from "@t3tools/source-control-core/server/IssueTracker";
import * as IssueTrackerHost from "@t3tools/source-control-core/server/IssueTrackerHost";

import * as KanbanApi from "./KanbanApi.ts";
import * as KanbanIssueTracker from "./KanbanIssueTracker.ts";

const TOKEN = "tok_secret";
const PROJECT = "11111111-1111-4111-8111-111111111111";
const LOGIN_CARD = "22222222-2222-4222-8222-222222222222";
const DONE_CARD = "33333333-3333-4333-8333-333333333333";
const NEW_CARD = "44444444-4444-4444-8444-444444444444";

const BOARD = {
  id: PROJECT,
  name: "Plataforma",
  members: [
    { id: "u1", name: "Ana Luz", handle: "ana.luz" },
    { id: "u2", name: "Beto" },
  ],
  columns: [
    { id: "ideas", name: "Ideias", cards: [] },
    {
      id: "todo",
      name: "A fazer",
      cards: [
        {
          id: LOGIN_CARD,
          number: 12,
          title: "Tela de login",
          description: "Ajustar botão",
          priority: "high",
          due: "2026-12-31",
          assignees: ["u1", "u2"],
          tags: ["web"],
          subtasks: [{ title: "Validar senha", done: true, assigneeId: "u1" }],
          checklist: [{ text: "Testar no celular", done: false }],
          comments: [
            { text: "primeiro", actor: { name: "Ana" }, at: "2026-12-02T10:00:00Z" },
            { text: "segundo", actor: { name: "Max", type: "integration" }, at: "2026-12-03" },
          ],
          creator: { name: "Ana" },
          createdAt: "2026-12-01T10:00:00Z",
        },
      ],
    },
    {
      id: "done",
      name: "Concluído",
      cards: [{ id: DONE_CARD, number: 3, title: "Feito", createdAt: "2026-11-01T10:00:00Z" }],
    },
  ],
  history: [{ cardId: DONE_CARD, action: "cards_move", at: "2026-12-20T10:00:00Z" }],
};

const answer = (value: unknown, isError = false) =>
  Response.json({
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: JSON.stringify(value) }], isError },
  });
const refusal = (code: string) => answer({ error: { code, message: `refused: ${code}` } }, true);

interface Call {
  readonly tool: string;
  readonly input: Record<string, unknown>;
}

function fakeKanban(tools: Record<string, (call: Call) => Response> = {}) {
  const calls: Call[] = [];
  const state = { version: 4 };
  const answers: Record<string, (call: Call) => Response> = {
    projects_list: () =>
      answer([
        { id: PROJECT, name: "Plataforma", archived: false, version: state.version },
        { id: "old", name: "Antigo", archived: true, version: 1 },
      ]),
    board_get: () => answer(BOARD),
    ...tools,
  };
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        expect(request.url).toBe("https://task.mindhouse.com.br/mcp");
        expect(request.headers.authorization).toBe(`Bearer ${TOKEN}`);
        const body = request.body;
        if (body._tag !== "Uint8Array") throw new Error("Expected a JSON body");
        const { params } = JSON.parse(new TextDecoder().decode(body.body));
        const call: Call = { tool: params.name, input: params.arguments };
        calls.push(call);
        return HttpClientResponse.fromWeb(
          request,
          answers[call.tool]?.(call) ?? answer({ result: {}, version: 5 }),
        );
      }),
    ),
  );
  const host = Layer.succeed(
    IssueTrackerHost.IssueTrackerHost,
    IssueTrackerHost.IssueTrackerHost.of({
      credentials: { get: () => Effect.succeedSome({ token: TOKEN, fields: {} }) },
    }),
  );
  const tracker = KanbanIssueTracker.make.pipe(
    Effect.map(
      (api) =>
        api as StandaloneIssueTrackerApi &
          Required<Pick<StandaloneIssueTrackerApi, "create" | "comment" | "update" | "setState">>,
    ),
    Effect.provide(KanbanApi.layer.pipe(Layer.provide(Layer.merge(http, host)))),
  );
  const writes = () => calls.filter(({ tool }) => tool !== "projects_list" && tool !== "board_get");
  return { tracker, calls, writes, state };
}

const target = { cwd: "/w/web", host: "task.mindhouse.com.br", scope: PROJECT };
const card = { ...target, key: "12" };
const list = { ...target, state: "all", involvement: "all", limit: 30, sort: "updated" } as const;

describe("KanbanIssueTracker", () => {
  it.effect("offers active projects to bind", () =>
    Effect.gen(function* () {
      const tracker = yield* fakeKanban().tracker;
      const probe = yield* tracker.probeCredential({ token: TOKEN, fields: {} });
      expect(probe.scopes).toEqual([{ key: PROJECT, name: "Plataforma" }]);
    }),
  );

  it.effect("lists cards by column stage, latest change, person and text", () =>
    Effect.gen(function* () {
      const tracker = yield* fakeKanban().tracker;
      const keys = (input: object) =>
        tracker
          .listIssues({ ...list, ...input })
          .pipe(Effect.map((page) => page.items.map((item) => item.key)));
      expect(yield* keys({})).toEqual(["3", "12"]);
      expect(yield* keys({ sort: "created" })).toEqual(["12", "3"]);
      expect(yield* keys({ state: "open" })).toEqual(["12"]);
      expect(yield* keys({ state: "closed" })).toEqual(["3"]);
      expect(yield* keys({ assignee: "ana.luz", labels: ["web"] })).toEqual(["12"]);
      expect(yield* keys({ assignee: "carla" })).toEqual([]);
      expect(yield* keys({ query: "BOTAO" })).toEqual(["12"]);
      expect(yield* keys({ query: "#3" })).toEqual(["3"]);

      const first = yield* tracker.listIssues({ ...list, limit: 1 });
      expect(first.board?.columns.map(({ id, count }) => [id, count])).toEqual([
        ["ideas", 0],
        ["todo", 1],
        ["done", 1],
      ]);
      const second = yield* tracker.listIssues({ ...list, limit: 1, cursor: first.nextCursor! });
      expect(second.items[0]?.boardCard).toEqual({
        columnId: "todo",
        position: 0,
        priority: "high",
        due: "2026-12-31",
      });
      expect([...first.items, ...second.items].map((item) => item.key)).toEqual(["3", "12"]);
      expect(second.nextCursor).toBeNull();
    }),
  );

  it.effect("names the member the token acts for, and nobody for an unlinked token", () =>
    Effect.gen(function* () {
      const viewer = (me: string) =>
        fakeKanban({ board_get: () => answer({ ...BOARD, me }) }).tracker.pipe(
          Effect.flatMap((api) => api.listIssues(list)),
          Effect.map((page) => page.board?.viewer),
        );
      expect(yield* viewer("u1")).toBe("ana.luz");
      expect(yield* viewer("token-id")).toBeUndefined();
    }),
  );

  it.effect("reads a whole card by its number or the id in its link", () =>
    Effect.gen(function* () {
      const tracker = yield* fakeKanban().tracker;
      const issue = yield* tracker.getIssue(card);
      expect(issue).toMatchObject({
        key: "12",
        displayKey: "#12",
        scopeName: "Plataforma",
        url: `https://task.mindhouse.com.br/projetos/${PROJECT}/cartoes/${LOGIN_CARD}`,
        state: { category: "open", name: "A fazer" },
        assignees: [{ login: "ana.luz", name: "Ana Luz" }, { login: "Beto" }],
        updatedAt: "2026-12-03T00:00:00.000Z",
      });
      expect(issue.states.map((state) => state.name)).toEqual(["Ideias", "A fazer", "Concluído"]);
      expect(issue.comments.map((comment) => comment.body)).toEqual(["segundo", "primeiro"]);
      for (const text of [
        "Ajustar botão",
        "- [x] Validar senha (Ana Luz)",
        "- [ ] Testar no celular",
        "**Prazo:** 2026-12-31",
      ]) {
        expect(issue.body).toContain(text);
      }

      const link = tracker.parseIssueUrl(new URL(issue.url))!;
      expect(link).toMatchObject({ scope: PROJECT, key: LOGIN_CARD });
      const linked = yield* tracker.getIssue({ ...target, key: link.key.toUpperCase() });
      expect(linked.key).toBe("12");
      expect(tracker.parseIssueUrl(new URL(issue.url.replace("task.", "evil.")))).toBeNull();
    }),
  );

  it.effect("reads a board again only when its version moves", () =>
    Effect.gen(function* () {
      const { tracker, calls, state } = fakeKanban();
      const api = yield* tracker;
      const boards = () => calls.filter(({ tool }) => tool === "board_get").length;
      yield* api.getIssue(card);
      yield* api.getIssue(card);
      expect(boards()).toBe(1);
      state.version = 5;
      yield* api.getIssue(card);
      expect(boards()).toBe(2);
    }),
  );

  it.effect("moves, comments, files and reassigns by the Kanban's own ids", () =>
    Effect.gen(function* () {
      const fake = fakeKanban({
        cards_create: () => answer({ result: { id: NEW_CARD, number: 13 }, version: 5 }),
      });
      const tracker = yield* fake.tracker;
      yield* tracker.setState({ ...card, state: "Concluído" });
      yield* tracker.comment({ ...card, body: "Pronto" });
      yield* tracker.update({ ...card, assignees: ["Ana Luz"], labels: [] });
      const created = yield* tracker.create({
        ...target,
        title: "Novo",
        body: "",
        labels: [],
        assignees: ["@ana.luz"],
      });
      expect(created).toMatchObject({ key: "13", displayKey: "#13" });
      const at = { projectId: PROJECT, version: 4 };
      expect(fake.writes()).toEqual([
        { tool: "cards_move", input: { ...at, cardId: LOGIN_CARD, columnId: "done" } },
        {
          tool: "comments_create",
          input: { ...at, cardId: LOGIN_CARD, text: "Pronto", mentions: [] },
        },
        { tool: "cards_update", input: { ...at, cardId: LOGIN_CARD, assignees: ["u1"], tags: [] } },
        {
          tool: "cards_create",
          input: { ...at, columnId: "todo", title: "Novo", assignees: ["u1"] },
        },
      ]);
    }),
  );

  it.effect(
    "creates in the chosen column, reorders within a column, and patches only edited fields",
    () =>
      Effect.gen(function* () {
        const fake = fakeKanban({
          cards_create: () => answer({ result: { id: NEW_CARD, number: 13 } }),
        });
        const api = yield* fake.tracker;
        const detail = yield* api.getIssue(card);
        expect(detail.kanban?.fields.description).toBe("Ajustar botão");
        expect(detail.kanban?.placement).toEqual({ columnId: "todo", position: 0, count: 1 });
        yield* api.create({
          ...target,
          title: "Novo",
          body: "",
          labels: [],
          assignees: [],
          columnId: "ideas",
        });
        yield* api.setState({ ...card, state: "A fazer", columnId: "todo", position: 0 });
        yield* api.setState({ ...card, state: "Concluído", columnId: "done", position: 1 });
        yield* api
          .setState({ ...card, state: "A fazer", columnId: "done", position: 1 })
          .pipe(Effect.flip);
        yield* api.update({ ...card, kanban: { due: null, priority: "urgent" } });
        const at = { projectId: PROJECT, version: 4 };
        expect(fake.writes()).toEqual([
          { tool: "cards_create", input: { ...at, title: "Novo", columnId: "ideas" } },
          { tool: "cards_move", input: { ...at, cardId: LOGIN_CARD, columnId: "todo", index: 0 } },
          { tool: "cards_move", input: { ...at, cardId: LOGIN_CARD, columnId: "done", index: 1 } },
          {
            tool: "cards_update",
            input: { ...at, cardId: LOGIN_CARD, due: null, priority: "urgent" },
          },
        ]);
      }),
  );

  it.effect("refuses an unknown column or person before writing", () =>
    Effect.gen(function* () {
      const fake = fakeKanban();
      const tracker = yield* fake.tracker;
      yield* tracker.setState({ ...card, state: "Arquivo" }).pipe(Effect.flip);
      yield* tracker.update({ ...card, assignees: ["Carla"] }).pipe(Effect.flip);
      const missing = yield* tracker.comment({ ...target, key: "99", body: "x" }).pipe(Effect.flip);
      expect(missing.reason).toBe("not-found");
      expect(fake.writes()).toEqual([]);
    }),
  );

  it.effect("repeats a write only after a version conflict", () =>
    Effect.gen(function* () {
      const fake = fakeKanban({
        comments_create: ({ input }) => {
          if (input.version !== 4) return answer({ result: { id: "c" }, version: 6 });
          fake.state.version = 5;
          return refusal("VERSION_CONFLICT");
        },
      });
      yield* (yield* fake.tracker).comment({ ...card, body: "Pronto" });
      expect(fake.writes().map(({ input }) => input.version)).toEqual([4, 5]);

      // Any of these may have saved the change, so none is sent twice.
      for (const response of [
        () => new Response(null, { status: 502 }),
        () => refusal("INTERNAL_ERROR"),
        () => new Response("<html>"),
      ]) {
        const unsure = fakeKanban({ comments_create: response });
        const error = yield* (yield* unsure.tracker)
          .comment({ ...card, body: "Pronto" })
          .pipe(Effect.flip);
        expect(error.detail).toContain("may have been saved");
        expect(unsure.writes()).toHaveLength(1);
      }
    }),
  );

  it.effect("reports a refused token without repeating it", () =>
    Effect.gen(function* () {
      const tracker = yield* fakeKanban({
        projects_list: () => new Response(null, { status: 401 }),
      }).tracker;
      const error = yield* tracker.listIssues(list).pipe(Effect.flip);
      expect(error.reason).toBe("unauthenticated");
      expect(JSON.stringify(error) + error.message).not.toContain(TOKEN);
    }),
  );
});
