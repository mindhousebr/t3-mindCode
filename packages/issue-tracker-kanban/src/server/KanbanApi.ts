/**
 * Mind's Kanban, read and written through its remote MCP endpoint (stateless JSON-RPC, one bearer
 * token). A board comes whole, so it is kept until the project's `version` moves.
 */
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { IssueTrackerKind, MIND_KANBAN_HOST } from "@t3tools/contracts/issue";
import {
  IssueTrackerError,
  type IssueTrackerCredential,
} from "@t3tools/source-control-core/server/IssueTracker";
import * as IssueTrackerHost from "@t3tools/source-control-core/server/IssueTrackerHost";

export const KIND = IssueTrackerKind.make("kanban");
export const HOST = MIND_KANBAN_HOST;
export const ORIGIN = `https://${HOST}`;
const REQUEST_TIMEOUT = "30 seconds";
const WRITE_ATTEMPTS = 3;
const MAX_BOARDS = 24;

const optional = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema));

const Project = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  archived: optional(Schema.Boolean),
  version: Schema.Number,
});
export type KanbanProject = typeof Project.Type;

const Member = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  handle: optional(Schema.String),
});
export type KanbanMember = typeof Member.Type;

const Actor = Schema.Struct({ type: optional(Schema.String), name: optional(Schema.String) });
export type KanbanActor = typeof Actor.Type;

const Comment = Schema.Struct({
  id: optional(Schema.String),
  text: optional(Schema.String),
  actor: optional(Actor),
  at: optional(Schema.String),
});
export type KanbanComment = typeof Comment.Type;

const Card = Schema.Struct({
  id: Schema.String,
  number: Schema.Int,
  title: Schema.String,
  description: optional(Schema.String),
  priority: optional(Schema.String),
  label: optional(Schema.String),
  due: optional(Schema.String),
  assignees: optional(Schema.Array(Schema.String)),
  tags: optional(Schema.Array(Schema.String)),
  subtasks: optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.optional(Schema.String),
        title: Schema.String,
        done: optional(Schema.Boolean),
        due: optional(Schema.String),
        assigneeId: optional(Schema.String),
      }),
    ),
  ),
  checklist: optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.optional(Schema.String),
        text: Schema.String,
        done: optional(Schema.Boolean),
      }),
    ),
  ),
  comments: optional(Schema.Array(Comment)),
  files: optional(Schema.Array(Schema.Struct({ name: optional(Schema.String) }))),
  creator: optional(Actor),
  createdAt: optional(Schema.String),
});
export type KanbanCard = typeof Card.Type;

const Column = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  overviewStage: optional(Schema.String),
  cards: optional(Schema.Array(Card)),
});
export type KanbanColumn = typeof Column.Type;

const Board = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  members: optional(Schema.Array(Member)),
  /** Who the token acts as: a member id once the token is linked to a user. */
  me: optional(Schema.String),
  columns: Schema.Array(Column),
  history: optional(
    Schema.Array(
      Schema.Struct({
        cardId: optional(Schema.String),
        action: optional(Schema.String),
        detail: optional(Schema.String),
        actor: optional(Actor),
        at: optional(Schema.String),
      }),
    ),
  ),
});
export type KanbanBoard = typeof Board.Type;

const Written = Schema.Struct({
  result: optional(
    Schema.Struct({ id: Schema.optional(Schema.Unknown), number: Schema.optional(Schema.Unknown) }),
  ),
});

const RpcAnswer = Schema.Struct({
  error: optional(
    Schema.Struct({ code: optional(Schema.Number), message: optional(Schema.String) }),
  ),
  result: optional(
    Schema.Struct({
      isError: optional(Schema.Boolean),
      content: optional(Schema.Array(Schema.Struct({ text: optional(Schema.String) }))),
    }),
  ),
});
const decodeToolError = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ error: Schema.Struct({ code: Schema.String, message: Schema.String }) }),
  ),
);

export const fail = (
  operation: string,
  reason: IssueTrackerError["reason"],
  detail: string,
  extra: { readonly retryAt?: number | undefined; readonly cause?: unknown } = {},
) =>
  new IssueTrackerError({
    tracker: KIND,
    operation,
    reason,
    detail,
    ...(extra.retryAt === undefined ? {} : { retryAt: extra.retryAt }),
    ...(extra.cause === undefined ? {} : { cause: extra.cause }),
  });

/** The one refusal that proves nothing was written, so the write may be sent again. */
class VersionConflict extends Schema.TaggedError<VersionConflict>()("VersionConflict", {}) {}

type WriteTool = "cards_create" | "cards_update" | "cards_move" | "comments_create";
type Tool = "projects_list" | "board_get" | WriteTool;

export class KanbanApi extends Context.Service<
  KanbanApi,
  {
    /** Takes the credential so it can vet a new one before it is stored. */
    readonly projects: (
      credential?: IssueTrackerCredential,
    ) => Effect.Effect<ReadonlyArray<KanbanProject>, IssueTrackerError>;
    readonly board: (projectId: string) => Effect.Effect<KanbanBoard, IssueTrackerError>;
    /** Sends one change at the project's current version; returns what was created, if named. */
    readonly write: (
      tool: WriteTool,
      projectId: string,
      input: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<
      { readonly id: string | null; readonly number: number | null },
      IssueTrackerError
    >;
  }
>()("@t3tools/issue-tracker-kanban/server/KanbanApi") {}

export const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const host = yield* IssueTrackerHost.IssueTrackerHost;
  const boards = new Map<string, { readonly version: number; readonly board: KanbanBoard }>();

  const storedToken = (operation: string) =>
    host.credentials.get(KIND).pipe(
      Effect.flatMap(
        Effect.fromOption(() =>
          fail(operation, "unauthenticated", "The Kanban is not connected on this server."),
        ),
      ),
      Effect.map((credential) => credential.token),
    );

  const call = Effect.fn("KanbanApi.call")(function* <S extends Schema.Top>(
    tool: Tool,
    schema: S,
    input: Readonly<Record<string, unknown>>,
    token: string,
  ): Effect.fn.Return<S["Type"], IssueTrackerError | VersionConflict, S["DecodingServices"]> {
    yield* Effect.annotateCurrentSpan({ "kanban.tool": tool });
    const writes = tool !== "projects_list" && tool !== "board_get";
    // A failure that does not prove a refusal leaves a write's outcome unknown.
    const broken = (detail: string, cause?: unknown) =>
      fail(
        tool,
        "failed",
        writes
          ? `${detail} The change may have been saved: check the card before retrying.`
          : detail,
        { cause },
      );
    const text = yield* Effect.gen(function* () {
      const response = yield* httpClient
        .execute(
          HttpClientRequest.post(`${ORIGIN}/mcp`).pipe(
            HttpClientRequest.setHeader("accept", "application/json, text/event-stream"),
            HttpClientRequest.bearerToken(token),
            HttpClientRequest.bodyJsonUnsafe({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name: tool, arguments: input },
            }),
          ),
        )
        .pipe(
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
          Effect.mapError(() => broken("The Kanban could not be reached.")),
        );
      if (response.status === 401) {
        return yield* fail(tool, "unauthenticated", "The Kanban rejected the token.");
      }
      if (response.status === 429) {
        const seconds = Number(response.headers["retry-after"] ?? Number.NaN);
        const now = yield* Clock.currentTimeMillis;
        return yield* fail(tool, "rate-limited", "The Kanban's rate limit was reached.", {
          retryAt: Number.isSafeInteger(seconds) ? now + seconds * 1_000 : undefined,
        });
      }
      if (response.status >= 500) {
        return yield* broken(`The Kanban returned HTTP ${response.status}.`);
      }
      if (response.status < 200 || response.status >= 300) {
        return yield* fail(tool, "failed", `The Kanban returned HTTP ${response.status}.`);
      }
      const answer = yield* HttpClientResponse.schemaBodyJson(RpcAnswer)(response).pipe(
        Effect.mapError((cause) => broken("The Kanban returned an unexpected body.", cause)),
      );
      if (answer.error != null) {
        const message = answer.error.message ?? "The Kanban refused the request.";
        // Bad request, unknown method and bad params are refused before anything runs.
        return yield* [-32600, -32601, -32602].includes(answer.error.code ?? 0)
          ? fail(tool, "failed", message)
          : broken(message);
      }
      const said = answer.result?.content?.[0]?.text ?? "";
      if (answer.result?.isError === true) {
        const refused = Option.getOrNull(decodeToolError(said))?.error;
        // Plain text comes from the MCP layer: bad arguments, or a tool outside the token's scope.
        if (refused === undefined) {
          return yield* fail(
            tool,
            "failed",
            said.slice(0, 300) || "The Kanban refused the request.",
          );
        }
        if (refused.code === "VERSION_CONFLICT") return yield* new VersionConflict();
        if (refused.code === "INTERNAL_ERROR") return yield* broken(refused.message);
        return yield* fail(
          tool,
          /not_?found/iu.test(refused.code) ? "not-found" : "failed",
          refused.message.slice(0, 300),
        );
      }
      return said;
    }).pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError((error) =>
        Cause.isTimeoutError(error) ? broken("The Kanban took too long to answer.") : error,
      ),
    );
    return yield* Schema.decodeEffect(Schema.fromJsonString(schema))(text).pipe(
      Effect.mapError((cause) => broken("The Kanban returned an unexpected body.", cause)),
    );
  });

  const read = <S extends Schema.Top>(
    tool: Tool,
    schema: S,
    input: Readonly<Record<string, unknown>>,
    token: string,
  ) =>
    call(tool, schema, input, token).pipe(
      Effect.catchTags({
        VersionConflict: () => Effect.fail(fail(tool, "failed", "The board changed. Try again.")),
      }),
    );

  const listProjects = (token: string) => read("projects_list", Schema.Array(Project), {}, token);

  const requireProject = Effect.fn("KanbanApi.requireProject")(function* (
    operation: string,
    projectId: string,
    token: string,
  ) {
    const id = projectId.trim().toLowerCase();
    const project = (yield* listProjects(token)).find((entry) => entry.id.toLowerCase() === id);
    if (project === undefined) {
      return yield* fail(
        operation,
        "not-found",
        "The Kanban has no such project, or this token cannot see it.",
      );
    }
    return project;
  });

  return KanbanApi.of({
    projects: Effect.fn("KanbanApi.projects")(function* (credential) {
      return yield* listProjects(credential?.token ?? (yield* storedToken("projects_list")));
    }),

    board: Effect.fn("KanbanApi.board")(function* (projectId) {
      const token = yield* storedToken("board_get");
      const project = yield* requireProject("board_get", projectId, token);
      const key = `${token} ${project.id}`;
      const kept = boards.get(key);
      if (kept?.version === project.version) return kept.board;
      const board = yield* read("board_get", Board, { projectId: project.id }, token);
      boards.delete(key);
      boards.set(key, { version: project.version, board });
      if (boards.size > MAX_BOARDS) boards.delete(boards.keys().next().value!);
      return board;
    }),

    write: Effect.fn("KanbanApi.write")(function* (tool, projectId, input) {
      const token = yield* storedToken(tool);
      for (let attempt = 1; attempt <= WRITE_ATTEMPTS; attempt += 1) {
        const { id, version } = yield* requireProject(tool, projectId, token);
        const answer = yield* call(tool, Written, { ...input, projectId: id, version }, token).pipe(
          Effect.catchTags({ VersionConflict: () => Effect.succeed(null) }),
        );
        if (answer === null) continue;
        return {
          id: typeof answer.result?.id === "string" ? answer.result.id : null,
          number: typeof answer.result?.number === "number" ? answer.result.number : null,
        };
      }
      return yield* fail(
        tool,
        "failed",
        "The board kept changing, so nothing was saved. Try again.",
      );
    }),
  });
});

export const layer = Layer.effect(KanbanApi, make);
