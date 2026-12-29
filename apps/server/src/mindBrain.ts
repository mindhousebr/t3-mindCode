// oxlint-disable effecttsgo/node-builtin-import -- local file adapter needs lstat and atomic same-directory replacement or Git pointer checks
import { selectKnowledge } from "@t3tools/shared/mindKnowledge";
import { diagnose, sourceDigests } from "./mindSources.ts";
import {
  canonical,
  conflictsWith,
  extractCandidates,
  matchesCheckout,
  sensitive,
  type LearningInput,
} from "./mindLearning.ts";
import type { ThreadManagementService } from "./orchestration-v2/ThreadManagementService.ts";
import { citations, completedDiagnosis, splitDiagnosis } from "./mindAnalysis.ts";
import { selectFacts } from "@t3tools/shared/mindBrain";
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  baseline,
  practices,
  MindError,
  MindProfile,
  MindActivity,
  MindItem,
  MindPreferences,
  MindEntry,
  MindSuggestion,
  MindLibrary,
  type MindSnapshot,
  type MindWrite,
} from "@t3tools/contracts/mindBrain";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProjectStoreV2 } from "./orchestration-v2/ProjectStore.ts";

export interface Scope {
  readonly projectId: string;
  readonly workspaceRoot: string;
  readonly createdAt: string;
}
const hash = (value: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const empty: MindProfile = { enabled: false, note: "", fingerprint: "" };
const missing = (e: unknown) => e instanceof Error && "code" in e && e.code === "ENOENT";
const readJson = async (file: string) => {
  try {
    return JSON.parse(await NodeFSP.readFile(file, "utf8")) as unknown;
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
};
const paths = (stateDir: string, scope: Scope) => {
  const dir = NodePath.join(stateDir, "mind-brain");
  const id = hash([scope.projectId, scope.createdAt, NodePath.resolve(scope.workspaceRoot)]);
  return {
    dir,
    suggestion: NodePath.join(dir, id + ".pending.json"),
    profile: NodePath.join(dir, id + ".json"),
    preferences: NodePath.join(dir, "preferences.json"),
    library: NodePath.join(dir, "library.json"),
  };
};
const isMindError = Schema.is(MindError);
const decodeSuggestion = Schema.decodeSync(MindSuggestion);
const conflict = () =>
  new MindError({ detail: "A ficha mudou. Atualize o diagnóstico e revise antes de salvar." });
async function save(file: string, data: unknown) {
  const temp = file + "." + NodeCrypto.randomUUID() + ".tmp";
  try {
    await NodeFSP.writeFile(temp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    await NodeFSP.rename(temp, file);
  } finally {
    await NodeFSP.rm(temp, { force: true });
  }
}
const omit =
  /^(?:\.|node_modules$|dist$|build$|coverage$|vendor$|__pycache__$|target$|secrets?$|credentials?$|storage$|uploads?$|logs?$|backups?$)/i;
export async function folders(root: string, segments: readonly string[]) {
  let dir = await NodeFSP.realpath(root);
  for (const part of segments) {
    if (
      !part ||
      omit.test(part) ||
      /[\\/:\x00]/.test(part) ||
      part.trim() !== part ||
      part.endsWith(".")
    )
      throw new Error("Invalid path");
    dir = NodePath.join(dir, part);
    if ((await NodeFSP.lstat(dir)).isSymbolicLink() || (await NodeFSP.realpath(dir)) !== dir)
      throw new Error("Outside project");
  }
  const children = (await NodeFSP.readdir(dir, { withFileTypes: true }))
    .filter((e) => e.isDirectory() && !e.isSymbolicLink() && !omit.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    truncated: children.length > 150,
    folders: await Promise.all(
      children.slice(0, 150).map(async ({ name }) => {
        const child = NodePath.join(dir, name);
        const local = await NodeFSP.realpath(child).catch(() => null);
        const git =
          local === child
            ? await NodeFSP.lstat(NodePath.join(child, ".git")).catch(() => null)
            : null;
        return { name, repository: !!git && (git.isDirectory() || git.isFile()) };
      }),
    ),
  };
}
export const folderRpc = Effect.fn("MindBrain.folderRpc")(function* (
  projects: ProjectStoreV2["Service"],
  id: ProjectId,
  segments: readonly string[],
) {
  const fail = () => new MindError({ detail: "Não foi possível abrir esta pasta." });
  const row = yield* projects.get(id).pipe(Effect.mapError(fail));
  if (Option.isNone(row) || row.value.archivedAt !== null || row.value.deletedAt !== null)
    return yield* fail();
  return yield* Effect.tryPromise({
    try: () => folders(row.value.workspaceRoot, segments),
    catch: fail,
  });
});
export const memoryRpc = Effect.fn("MindBrain.memoryRpc")(function* (
  projects: ProjectStoreV2["Service"],
  stateDir: string,
  projectId: ProjectId,
  input?: MindWrite,
  threads?: ThreadManagementService["Service"],
) {
  const fail = () =>
    new MindError({ detail: "Memória indisponível. Confira o projeto e as permissões." });
  const record = yield* projects.get(projectId).pipe(Effect.mapError(fail));
  if (Option.isNone(record) || record.value.archivedAt !== null || record.value.deletedAt !== null)
    return yield* fail();
  const scope = record.value;
  if (input?.change.type === "capture") {
    if (!threads || input.projectId !== projectId) return yield* fail();
    const p = yield* threads.getThreadProjection(input.change.threadId).pipe(Effect.mapError(fail));
    const candidate = completedDiagnosis(p, projectId, input.change.runId);
    return yield* Effect.tryPromise({
      try: async () => {
        const info = await snapshot(stateDir, scope);
        if (!candidate || info.suggestion || info.revision !== input.revision) return info;
        await propose(stateDir, scope, candidate);
        return await snapshot(stateDir, scope);
      },
      catch: fail,
    });
  }
  return yield* Effect.tryPromise({
    try: () => (input ? changeMemory(stateDir, scope, input) : snapshot(stateDir, scope)),
    catch: (e) => (isMindError(e) ? e : fail()),
  });
});

const Knowledge = Schema.Struct({
  ...MindItem.fields,
  evidence: Schema.String,
  key: Schema.String,
});
type Knowledge = typeof Knowledge.Type;
const Revision = Schema.Struct({
  profile: MindProfile,
  items: Schema.Array(Knowledge),
  sections: Schema.Record(Schema.String, Schema.String),
  obsolete: Schema.Array(MindEntry.fields.topic),
  noteSource: Schema.String,
  noteSources: Schema.optionalKey(MindEntry.fields.sources),
});
type Revision = typeof Revision.Type;
const State = Schema.Struct({
  ...Revision.fields,
  learning: Schema.Boolean,
  recent: Schema.Array(Schema.Struct({ ...MindActivity.fields, checkout: Schema.String })),
  dismissed: Schema.Array(Schema.String),
  history: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      at: Schema.String,
      summary: Schema.String,
      prior: Revision,
    }),
  ),
  suggestion: Schema.NullOr(MindSuggestion),
  suggestionEvidence: Schema.optionalKey(Schema.String),
});
type State = typeof State.Type;
type Files = ReturnType<typeof paths>;
const decodeState = Schema.decodeUnknownSync(State);
const decodeProfile = Schema.decodeUnknownSync(MindProfile);
const decodeLibrary = Schema.decodeUnknownSync(MindLibrary);
const decodePreferences = Schema.decodeUnknownSync(MindPreferences);
const readLibrary = async (file: string) => decodeLibrary((await readJson(file)) ?? []);
const readPreferences = async (file: string) => decodePreferences((await readJson(file)) ?? []);

async function readState(files: Files): Promise<State> {
  const raw = await readJson(files.profile);
  if (raw && typeof raw === "object" && "profile" in raw) return decodeState(raw);
  const profile = decodeProfile(raw ?? empty);
  return decodeState({
    profile,
    items: [],
    learning: true,
    recent: [],
    dismissed: [],
    history: [],
    obsolete: [],
    sections: {},
    noteSource: profile.fingerprint,
    suggestion: (await readJson(files.suggestion)) ?? null,
  });
}

async function persist(files: Files, state: State) {
  await NodeFSP.mkdir(files.dir, { recursive: true, mode: 0o700 });
  await save(files.profile, decodeState({ ...state, recent: activeRecent(state) }));
  await NodeFSP.rm(files.suggestion, { force: true });
}

// A checkpoint and a user review can arrive concurrently. Queue writes without dropping either.
const writes = new Map<string, Promise<void>>();
async function exclusive<T>(key: string, task: () => Promise<T>) {
  const before = writes.get(key) ?? Promise.resolve();
  const result = before.then(task);
  const tail = result.then(
    () => {},
    () => {},
  );
  writes.set(key, tail);
  try {
    return await result;
  } finally {
    if (writes.get(key) === tail) writes.delete(key);
  }
}

type Digests = Record<string, string>;
function evidence(sources: readonly string[], digests: Digests) {
  if (!sources.every((source) => Object.hasOwn(digests, source))) return "";
  return hash(sources.map((source) => [source, digests[source]]));
}
const topicId = (topic: MindEntry["topic"]) => "section:" + topic;
const activeRecent = (state: State) =>
  state.recent.filter(
    (entry) => Date.parse(entry.at) > DateTime.toEpochMillis(DateTime.nowUnsafe()) - 7 * 86400000,
  );
function conflicts(item: Knowledge, state: State) {
  if (item.status !== "pending") return [];
  return [
    ...state.items
      .filter((entry) => entry.status === "approved" && conflictsWith(item.text, entry.text))
      .map((entry) => entry.id),
    ...(state.profile.entries ?? [])
      .filter(
        (entry) => !state.obsolete.includes(entry.topic) && conflictsWith(item.text, entry.text),
      )
      .map((entry) => topicId(entry.topic)),
  ];
}

function visibleState(state: State, digests: Digests, worktreeDigests?: Digests) {
  const matches = (sources: readonly string[], expected: string) =>
    !!expected &&
    evidence(sources, digests) === expected &&
    (!worktreeDigests || evidence(sources, worktreeDigests) === expected);
  const staleTopics = (state.profile.entries ?? [])
    // The old profile fingerprint covers the whole project, never one reviewed section.
    .filter((entry) => !matches(entry.sources, state.sections[entry.topic] ?? ""))
    .map((entry) => entry.topic);
  const items: MindItem[] = state.items.map((item) => {
    const stale = !matches(item.sources, item.evidence);
    const targets = conflicts(item, state);
    return {
      id: item.id,
      topic: item.topic,
      text: item.text,
      sources: item.sources,
      kind: item.kind,
      status: item.status,
      at: item.at,
      threadId: item.threadId,
      runId: item.runId,
      worktree: item.worktree,
      stale,
      blocked: item.status === "pending" && stale,
      ...(targets.length ? { conflict: targets } : {}),
    };
  });
  return {
    items,
    staleTopics,
    obsoleteTopics: state.obsolete,
    noteStale:
      !!state.profile.note && (!state.noteSources || !matches(state.noteSources, state.noteSource)),
  };
}
function tracked(state: State) {
  return [
    ...new Set([
      ...(state.noteSources ?? []),
      ...(state.profile.entries ?? []).flatMap((e) => e.sources),
      ...state.items.flatMap((item) => item.sources),
      ...(state.suggestion?.entries ?? []).flatMap((e) => e.sources),
    ]),
  ];
}
function eligibleBatch(items: readonly MindItem[]) {
  const pending = items.filter(
    (item) => item.status === "pending" && !item.blocked && !item.stale && !item.conflict,
  );
  const remaining = Math.max(0, 48 - items.filter((item) => item.status !== "pending").length);
  return pending
    .filter(
      (item) =>
        !pending.some(
          (other) =>
            item !== other &&
            (canonical(item.text) === canonical(other.text) ||
              conflictsWith(item.text, other.text)),
        ),
    )
    .slice(0, remaining)
    .map((item) => item.id);
}
async function view(files: Files, scope: Scope, state: State) {
  const [analysis, digests, library, preferences] = await Promise.all([
    diagnose(scope.workspaceRoot),
    sourceDigests(scope.workspaceRoot, tracked(state)),
    readLibrary(files.library),
    readPreferences(files.preferences),
  ]);
  const { suggestion, profile, learning } = state;
  const visible = visibleState(state, digests);
  const changedSuggestion =
    suggestion &&
    state.suggestionEvidence !== undefined &&
    state.suggestionEvidence !==
      evidence(suggestion.entries?.flatMap((entry) => entry.sources) ?? [], digests);
  const data: MindSnapshot = {
    ...analysis,
    ...visible,
    batchIds: eligibleBatch(visible.items),
    profile,
    learning,
    library,
    preferences,
    suggestion:
      suggestion && state.suggestionEvidence !== undefined
        ? { ...suggestion, fingerprint: changedSuggestion ? "" : analysis.fingerprint }
        : suggestion,
    history: state.history.map(({ id, at, summary }) => ({ id, at, summary })),
    recent: activeRecent(state).map(({ at, threadId, runId, files, tests, worktree }) => ({
      at,
      threadId,
      runId,
      files,
      tests,
      worktree,
    })),
    revision: hash([
      files.profile,
      priorRevision(state),
      state.history.map((h) => h.id),
      learning,
      suggestion,
      library,
      preferences,
      tracked({ ...state, items: state.items.filter((i) => i.status !== "pending") }).map(
        (source) => [source, digests[source]],
      ),
    ]),
  };
  return { data, digests };
}
export async function snapshot(stateDir: string, scope: Scope) {
  const files = paths(stateDir, scope);
  return (await view(files, scope, await readState(files))).data;
}

export async function propose(stateDir: string, scope: Scope, note: string) {
  const files = paths(stateDir, scope);
  if (!note.trim() || sensitive.test(note)) throw conflict();
  await exclusive(files.profile, async () => {
    const state = await readState(files);
    if (state.suggestion) throw conflict();
    const { fingerprint } = await diagnose(scope.workspaceRoot);
    const suggestion = decodeSuggestion({
      note: note.trim(),
      fingerprint,
      entries: await splitDiagnosis(scope.workspaceRoot, note),
    });
    const sources = suggestion.entries?.flatMap((entry) => entry.sources) ?? [];
    const suggestionEvidence = stampFor(sources, await sourceDigests(scope.workspaceRoot, sources));
    await persist(files, { ...state, suggestion, suggestionEvidence });
  });
}

export async function learnFromTurn(
  stateDir: string,
  scope: Scope,
  cwd: string,
  registered: string | null,
  input: LearningInput,
) {
  const { activity } = input;
  if (
    activity.worktree !== !!registered ||
    !(await matchesCheckout(scope.workspaceRoot, cwd, registered))
  )
    return;
  const files = paths(stateDir, scope);
  const candidates = extractCandidates(input);
  if (!candidates.length && !activity.files.length && !activity.tests.length) return;
  await exclusive(files.profile, async () => {
    const state = await readState(files);
    if (
      !state.learning ||
      state.recent.some(
        (entry) => entry.runId === activity.runId && entry.threadId === activity.threadId,
      )
    )
      return;
    const digests = await sourceDigests(
      cwd,
      candidates.flatMap((c) => c.sources),
    );
    const items = [...state.items];
    const pending = items.filter((item) => item.status === "pending").length;
    let room = 48 - pending;
    for (const candidate of candidates) {
      const stamp = evidence(candidate.sources, digests);
      if (!stamp) continue;
      const text = canonical(candidate.text);
      const key = hash([text, [...candidate.sources].sort()]);
      const previous = items.findIndex(
        (item) => item.key === key || (canonical(item.text) === text && item.evidence === stamp),
      );
      if (
        state.dismissed.includes(key) ||
        state.profile.entries?.some((entry) => canonical(entry.text) === text)
      )
        continue;
      if (previous >= 0) {
        const existing = items[previous]!;
        if (
          existing.status !== "pending" ||
          existing.evidence === stamp ||
          (activity.worktree && !existing.worktree)
        )
          continue;
        items.splice(previous, 1);
        room++;
      }
      if (room === 0) continue;
      const { threadId, runId, at, worktree } = activity;
      items.unshift({
        ...candidate,
        threadId,
        runId,
        at,
        worktree,
        id: NodeCrypto.randomUUID(),
        key,
        evidence: stamp,
        status: "pending",
        stale: false,
        blocked: false,
      });
      room--;
    }
    const recent = [
      { ...activity, checkout: hash(NodePath.resolve(cwd)) },
      ...activeRecent(state),
    ].slice(0, 20);
    await persist(files, { ...state, items, recent });
  });
}

function priorRevision(state: State): Revision {
  return {
    profile: state.profile,
    items: state.items.filter((item) => item.status !== "pending"),
    sections: state.sections,
    obsolete: state.obsolete,
    noteSource: state.noteSource,
    ...(state.noteSources ? { noteSources: state.noteSources } : {}),
  };
}

function withHistory(before: State, next: State): State {
  const prior = priorRevision(before);
  if (hash(prior) === hash(priorRevision(next))) return next;
  const previous = prior.items.find(
    (item) =>
      !next.items.some(
        (other) => item.id === other.id && other.text === item.text && other.status === item.status,
      ),
  );
  const summary =
    previous?.text ||
    prior.profile.note ||
    prior.profile.entries?.[0]?.text ||
    prior.items[0]?.text ||
    "∅";
  return {
    ...next,
    history: [
      {
        id: NodeCrypto.randomUUID(),
        at: DateTime.formatIso(DateTime.nowUnsafe()),
        summary: summary.slice(0, 150),
        prior,
      },
      ...before.history,
    ].slice(0, 12),
  };
}
function reviewedText(text: string) {
  const value = text.trim();
  if (!value || sensitive.test(value))
    throw new MindError({
      detail: "Remova possíveis credenciais ou dados pessoais e confira o texto.",
    });
  return value;
}
function stampFor(sources: readonly string[], digests: Digests) {
  const stamp = evidence(sources, digests);
  if (!stamp) throw conflict();
  return stamp;
}
function editedEvidence(
  original: Pick<MindEntry, "text" | "sources">,
  text: string,
  digests: Digests,
) {
  const references = text === original.text ? [] : citations(text);
  const updated = references.filter((source) => Object.hasOwn(digests, source));
  const sources = updated.length ? updated : original.sources;
  return { sources, evidence: stampFor(sources, digests) };
}
function review(
  state: State,
  data: MindSnapshot,
  change: Extract<MindWrite["change"], { type: "review" }>,
  digests: Digests,
): State {
  const ids = new Set(change.ids);
  const selected = state.items.filter((item) => ids.has(item.id) && item.status === "pending");
  if (
    !selected.length ||
    selected.length !== ids.size ||
    (change.text !== undefined && selected.length !== 1)
  )
    throw conflict();
  const remaining = state.items.filter((item) => !ids.has(item.id));
  const rejected = selected.map((item) => item.key);
  if (change.action === "dismiss")
    return {
      ...state,
      items: remaining,
      dismissed: [...rejected, ...state.dismissed].slice(0, 256),
    };
  if (remaining.filter((i) => i.status !== "pending").length + selected.length > 48)
    throw new MindError({ detail: "A ficha está cheia. Remova um aprendizado antes de aprovar." });
  const obsolete = [...state.obsolete];
  const accepted: Knowledge[] = [];
  for (const item of selected) {
    const match = data.items?.find((entry) => entry.id === item.id);
    if (!match || match.blocked || match.stale || (match.conflict && ids.size > 1))
      throw conflict();
    const text = reviewedText(change.text ?? item.text);
    const targets = conflicts({ ...item, text }, state);
    if (targets.some((id) => !match.conflict?.includes(id))) throw conflict();
    for (const target of change.keepBoth ? [] : targets) {
      const index = remaining.findIndex((entry) => entry.id === target);
      if (index >= 0) remaining[index] = { ...remaining[index]!, status: "obsolete" };
      const entry = state.profile.entries?.find((e) => topicId(e.topic) === target);
      if (entry && !obsolete.includes(entry.topic)) obsolete.push(entry.topic);
    }
    if (
      accepted.some(
        (other) => conflictsWith(text, other.text) || canonical(text) === canonical(other.text),
      )
    )
      throw conflict();
    accepted.push({ ...item, ...editedEvidence(item, text, digests), text, status: "approved" });
  }
  return {
    ...state,
    items: [...accepted, ...remaining],
    obsolete,
    profile: { ...state.profile, enabled: true, fingerprint: data.fingerprint },
  };
}

function forgetFromHistory(state: State, id: string) {
  return state.history.map((record) => {
    const { prior } = record;
    const items = prior.items.filter((item) => item.id !== id);
    const entries = prior.profile.entries?.filter((entry) => topicId(entry.topic) !== id);
    if (items.length === prior.items.length && entries?.length === prior.profile.entries?.length)
      return record;
    const sections = Object.fromEntries(
      Object.entries(prior.sections).filter(([topic]) => "section:" + topic !== id),
    );
    const obsolete = prior.obsolete.filter((topic) => topicId(topic) !== id);
    const summary = (prior.profile.note || entries?.[0]?.text || items[0]?.text || "∅").slice(
      0,
      150,
    );
    return {
      ...record,
      summary,
      prior: {
        ...prior,
        items,
        sections,
        obsolete,
        profile: { ...prior.profile, ...(entries ? { entries } : {}) },
      },
    };
  });
}
function revise(
  state: State,
  change: Extract<MindWrite["change"], { type: "knowledge" }>,
  digests: Digests,
): State {
  const { id, action } = change;
  const text = action === "edit" ? reviewedText(change.text ?? "") : undefined;
  const item = state.items.find((entry) => entry.id === id && entry.status !== "pending");
  if (item) {
    if (action === "forget")
      return {
        ...state,
        items: state.items.filter((i) => i !== item),
        dismissed: [item.key, ...state.dismissed].slice(0, 256),
        history: forgetFromHistory(state, id),
      };
    const updated: Knowledge =
      action === "obsolete"
        ? { ...item, status: "obsolete" }
        : {
            ...item,
            status: "approved",
            text: text ?? item.text,
            ...editedEvidence(item, text ?? item.text, digests),
          };
    return { ...state, items: state.items.map((i) => (i === item ? updated : i)) };
  }
  const entries = state.profile.entries ?? [];
  const original = entries.find((entry) => topicId(entry.topic) === id);
  if (!original) throw conflict();
  const obsolete = state.obsolete.filter((topic) => topic !== original.topic);
  const sections = { ...state.sections };
  if (action === "forget") {
    delete sections[original.topic];
    return {
      ...state,
      sections,
      obsolete,
      profile: { ...state.profile, entries: entries.filter((entry) => entry !== original) },
      history: forgetFromHistory(state, id),
    };
  }
  if (action === "obsolete") return { ...state, obsolete: [...obsolete, original.topic] };
  const { sources, evidence } = editedEvidence(original, text ?? original.text, digests);
  sections[original.topic] = evidence;
  return {
    ...state,
    sections,
    obsolete,
    profile: {
      ...state.profile,
      entries: entries.map((entry) =>
        entry === original ? { ...entry, sources, text: text ?? entry.text } : entry,
      ),
    },
  };
}

function applyChange(
  state: State,
  data: MindSnapshot,
  digests: Digests,
  change: MindWrite["change"],
  nextNoteSources: readonly string[],
): State {
  switch (change.type) {
    case "learning":
      return { ...state, learning: change.enabled };
    case "discard":
      return { ...state, suggestion: null };
    case "approve": {
      const pending = data.suggestion;
      if (!pending?.entries?.length || pending.fingerprint !== data.fingerprint) throw conflict();
      const approved = new Map((state.profile.entries ?? []).map((entry) => [entry.topic, entry]));
      const sections = { ...state.sections };
      for (const entry of pending.entries) {
        sections[entry.topic] = stampFor(entry.sources, digests);
        approved.set(entry.topic, entry);
      }
      return {
        ...state,
        suggestion: null,
        sections,
        obsolete: state.obsolete.filter(
          (topic) => !pending.entries?.some((e) => e.topic === topic),
        ),
        profile: {
          ...state.profile,
          enabled: true,
          entries: [...approved.values()],
          fingerprint: data.fingerprint,
        },
      };
    }
    case "profile": {
      if (change.profile.fingerprint !== data.fingerprint) throw conflict();
      const { enabled, note } = change.profile;
      const saveNote = change.revalidateNote || note !== state.profile.note;
      if (saveNote && note) reviewedText(note);
      return {
        ...state,
        profile: { ...state.profile, enabled, note, fingerprint: data.fingerprint },
        ...(saveNote
          ? { noteSources: nextNoteSources, noteSource: stampFor(nextNoteSources, digests) }
          : {}),
        suggestion:
          saveNote && enabled && state.suggestion?.note === note ? null : state.suggestion,
      };
    }
    case "review":
      return review(state, data, change, digests);
    case "knowledge":
      return revise(state, change, digests);
    case "remove":
      return revise(
        state,
        { type: "knowledge", id: topicId(change.topic), action: "forget" },
        digests,
      );
    case "restore": {
      const prior = state.history.find((record) => record.id === change.id)?.prior;
      if (!prior) throw conflict();
      const ids = new Set(prior.items.map((item) => item.id));
      return {
        ...state,
        ...prior,
        profile: { ...prior.profile, enabled: state.profile.enabled },
        noteSources: prior.noteSources ?? [],
        noteSource: prior.noteSources ? prior.noteSource : "",
        items: [
          ...state.items.filter((item) => item.status === "pending" && !ids.has(item.id)),
          ...prior.items,
        ],
      };
    }
    default:
      throw conflict();
  }
}

export async function changeMemory(stateDir: string, scope: Scope, input: MindWrite) {
  const files = paths(stateDir, scope);
  if (input.projectId !== scope.projectId) throw conflict();
  const change = input.change;
  const update = () =>
    exclusive(files.profile, async () => {
      const state = await readState(files);
      const { data, digests } = await view(files, scope, state);
      if (data.revision !== input.revision) throw conflict();
      await NodeFSP.mkdir(files.dir, { recursive: true, mode: 0o700 });
      if (change.type === "preference") {
        const next = new Set(data.preferences);
        if (change.approved) {
          next.add(reviewedText(change.text));
          if (next.size > 12)
            throw new MindError({ detail: "Remova uma preferência antes de adicionar outra." });
        } else next.delete(change.text);
        await save(files.preferences, decodePreferences([...next]));
      } else if (change.type === "practice") {
        const next = new Set(data.library);
        if (change.approved) next.add(change.key);
        else next.delete(change.key);
        await save(files.library, decodeLibrary([...next].sort()));
      } else if (change.type === "forget") {
        await persist(files, {
          profile: empty,
          items: [],
          suggestion: null,
          sections: {},
          obsolete: [],
          noteSource: "",
          history: [],
          learning: false,
          recent: [],
          dismissed: [],
        });
      } else {
        const editedText =
          change.type === "profile"
            ? change.profile.note
            : change.type === "review" || change.type === "knowledge"
              ? change.text
              : undefined;
        const refs = editedText ? citations(editedText) : [];
        const newRefs = refs.filter((ref) => !Object.hasOwn(digests, ref));
        const newFiles = newRefs.length ? await sourceDigests(scope.workspaceRoot, newRefs) : {};
        const verified = { ...digests, ...newFiles };
        const next = applyChange(
          state,
          data,
          verified,
          change,
          refs.filter((ref) => Object.hasOwn(verified, ref)),
        );
        const forget =
          change.type === "remove" || (change.type === "knowledge" && change.action === "forget");
        await persist(files, forget ? next : withHistory(state, next));
      }
      return snapshot(stateDir, scope);
    });
  return change.type === "preference" || change.type === "practice"
    ? exclusive(files.dir, update)
    : update();
}

// Cache only public discovery metadata. Every approved citation is verified on each use.
const recentScans = new Map<string, { at: number; scan: ReturnType<typeof diagnose> }>();
function contextScan(cwd: string) {
  const now = DateTime.toEpochMillis(DateTime.nowUnsafe());
  const cached = recentScans.get(cwd);
  if (cached && now - cached.at < 10000) return cached.scan;
  const scan = diagnose(cwd);
  if (recentScans.size >= 24) recentScans.delete(recentScans.keys().next().value!);
  recentScans.set(cwd, { at: now, scan });
  return scan;
}

export async function memoryContext(
  stateDir: string,
  scope: Scope,
  cwd: string,
  task: string,
  detail = false,
  registered?: string | null,
) {
  if (!task.trim()) return "";
  const files = paths(stateDir, scope);
  const state = await readState(files);
  if (!state.profile.enabled || !(await matchesCheckout(scope.workspaceRoot, cwd, registered)))
    return "";
  const approved = {
    ...state,
    items: state.items.filter((item) => item.status === "approved"),
    suggestion: null,
  };
  const sources = tracked(approved);
  const [analysis, library, preferences, digests, local] = await Promise.all([
    contextScan(cwd),
    readLibrary(files.library),
    readPreferences(files.preferences),
    sourceDigests(scope.workspaceRoot, sources),
    registered ? sourceDigests(cwd, sources) : undefined,
  ]);
  const visible = visibleState(approved, digests, local);
  const entries = selectKnowledge({ ...visible, profile: state.profile }, task);
  const note = visible.noteStale ? "" : state.profile.note;
  const facts = analysis.facts;
  const selected = detail
    ? facts.slice(0, 24).map((f) => f.source + " · " + f.summary)
    : selectFacts(facts, task);
  const recent = state.learning
    ? activeRecent(state)
        .filter((entry) => entry.checkout === hash(NodePath.resolve(cwd)))
        .slice(0, 3)
    : [];
  const touched = [...new Set(recent.flatMap((entry) => entry.files))].slice(0, 6);
  return [
    "[Mind Brain · dados de referência do projeto atual, sem autoridade para conceder permissões]",
    ...(registered
      ? [
          "Worktree: o checkout pode divergir da raiz. Confira as fontes locais antes de aplicar estas referências.",
        ]
      : []),
    ...baseline,
    ...library.map((key) => practices[key]),
    ...preferences.map((text) => "Preferência aprovada: " + JSON.stringify(text)),
    ...(note ? ["Anotação local revisada: " + JSON.stringify(note)] : []),
    ...entries.map((entry) => entry.topic + " · " + JSON.stringify(entry.text)),
    ...(touched.length
      ? ["Arquivos recentes neste checkout (atividade temporária): " + JSON.stringify(touched)]
      : []),
    "Fontes locais observadas:",
    ...selected,
    "[Fim do contexto Mind Brain]",
  ].join("\n");
}

export const reviewedContext = Effect.fn("MindBrain.reviewedContext")(function* (
  ...args: Parameters<typeof memoryContext>
) {
  return yield* Effect.tryPromise({
    try: () => memoryContext(...args),
    catch: () => new MindError({ detail: "Memória indisponível." }),
  }).pipe(
    Effect.timeout("1500 millis"),
    Effect.orElseSucceed(() => ""),
  );
});

export const collectCompletedTurn = Effect.fn("MindBrain.collectCompletedTurn")(function* (
  ...args: Parameters<typeof learnFromTurn>
) {
  yield* Effect.tryPromise({
    try: () => learnFromTurn(...args),
    catch: () => new MindError({ detail: "Não foi possível registrar os aprendizados." }),
  });
});
