import * as Schema from "effect/Schema";
import { ProjectId, RunId, ThreadId } from "./baseSchemas.ts";

// Only the IDs of editorially reviewed, generic practices can cross project boundaries.
export const practices = {
  consumers: "Mapear todos os consumidores antes de alterar um contrato.",
  isolation: "Testar acesso negado e isolamento com dados fictícios.",
  forms: "Verificar foco, cancelamento e perda de dados em formulários.",
  migration: "Comparar erros, campos ausentes e valores nulos ao migrar uma API.",
} as const;
export const baseline = [
  "Verificar o reaproveitamento de soluções locais.",
  "Conferir permissões e limites de acesso.",
  "Documentar mudanças de comportamento.",
  "Testar os impactos e relatar lacunas.",
] as const;
const Practice = Schema.Literals(["consumers", "isolation", "forms", "migration"]);
export type Practice = typeof Practice.Type;
export const subjects = [
  "Arquitetura",
  "Interface",
  "Negócio",
  "Segurança",
  "Reaproveitamento",
  "Testes",
  "Documentação",
  "Geral",
  "Fluxograma",
] as const;
export const maxMindNote = 16_000;
export const mindDiagnosisPrefix = "Mind Brain. Diagnóstico do projeto atual";
export const maxMindDiagram = 3_500;
const diagramSource = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxMindDiagram),
);
export const MindDiagrams = Schema.Struct({
  modules: Schema.optionalKey(diagramSource),
  request: Schema.optionalKey(diagramSource),
});
export type MindDiagrams = typeof MindDiagrams.Type;
export const MindEntry = Schema.Struct({
  topic: Schema.Literals(subjects),
  diagrams: Schema.optionalKey(MindDiagrams),
  text: Schema.String.check(Schema.isMaxLength(1200)),
  sources: Schema.Array(Schema.String.check(Schema.isMaxLength(240))).check(Schema.isMaxLength(6)),
});
export type MindEntry = typeof MindEntry.Type;
export const MindProfile = Schema.Struct({
  enabled: Schema.Boolean,
  entries: Schema.optionalKey(Schema.Array(MindEntry).check(Schema.isMaxLength(subjects.length))),
  note: Schema.String.check(Schema.isMaxLength(1200)),
  fingerprint: Schema.String.check(Schema.isMaxLength(64)),
});
export type MindProfile = typeof MindProfile.Type;
export const MindLibrary = Schema.Array(Practice).check(Schema.isMaxLength(4));
export const MindTree = Schema.Struct({
  projectId: ProjectId,
  segments: Schema.Array(Schema.String.check(Schema.isMaxLength(255))).check(
    Schema.isMaxLength(24),
  ),
});
export const MindFolders = Schema.Struct({
  folders: Schema.Array(Schema.Struct({ name: Schema.String, repository: Schema.Boolean })),
  truncated: Schema.Boolean,
});
export const MindRead = Schema.Struct({ projectId: ProjectId });
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(96));
const Content = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1200));
const Preference = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(300));
export const MindPreferences = Schema.Array(Preference).check(Schema.isMaxLength(12));
const Origin = {
  threadId: ThreadId,
  runId: RunId,
  at: Schema.String,
  worktree: Schema.Boolean,
};
export const MindActivity = Schema.Struct({
  ...Origin,
  files: Schema.Array(Schema.String).check(Schema.isMaxLength(16)),
  tests: Schema.Array(Schema.String).check(Schema.isMaxLength(6)),
});
export type MindActivity = typeof MindActivity.Type;
export const MindItem = Schema.Struct({
  ...Origin,
  id: Id,
  topic: Schema.Literals(subjects),
  text: Content,
  sources: MindEntry.fields.sources,
  kind: Schema.Literals(["decision", "inference", "fact"]),
  status: Schema.Literals(["pending", "approved", "obsolete"]),
  stale: Schema.Boolean,
  blocked: Schema.Boolean,
  conflict: Schema.optionalKey(Schema.Array(Id)),
});
export type MindItem = typeof MindItem.Type;
export const MindWrite = Schema.Struct({
  projectId: ProjectId,
  revision: Schema.String.check(Schema.isMaxLength(64)),
  change: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("profile"),
      profile: MindProfile,
      revalidateNote: Schema.optionalKey(Schema.Boolean),
    }),
    Schema.Struct({ type: Schema.Literal("practice"), key: Practice, approved: Schema.Boolean }),
    Schema.Struct({ type: Schema.Literal("forget") }),
    Schema.Struct({ type: Schema.Literal("capture"), threadId: ThreadId, runId: RunId }),
    Schema.Struct({ type: Schema.Literal("approve") }),
    Schema.Struct({ type: Schema.Literal("remove"), topic: Schema.Literals(subjects) }),
    Schema.Struct({ type: Schema.Literal("discard") }),
    Schema.Struct({ type: Schema.Literal("learning"), enabled: Schema.Boolean }),
    Schema.Struct({
      type: Schema.Literal("review"),
      ids: Schema.Array(Id).check(Schema.isMinLength(1), Schema.isMaxLength(48)),
      action: Schema.Literals(["approve", "dismiss"]),
      keepBoth: Schema.optionalKey(Schema.Boolean),
      text: Schema.optionalKey(Content),
    }),
    Schema.Struct({
      type: Schema.Literal("knowledge"),
      id: Id,
      action: Schema.Literals(["edit", "obsolete", "forget", "revalidate"]),
      text: Schema.optionalKey(Content),
    }),
    Schema.Struct({ type: Schema.Literal("restore"), id: Id }),
    Schema.Struct({
      type: Schema.Literal("preference"),
      text: Preference,
      approved: Schema.Boolean,
    }),
  ]),
});
export type MindWrite = typeof MindWrite.Type;
export const MindSuggestion = Schema.Struct({
  entries: Schema.optionalKey(Schema.Array(MindEntry).check(Schema.isMaxLength(subjects.length))),
  note: Schema.String.check(Schema.isMaxLength(maxMindNote)),
  fingerprint: Schema.String.check(Schema.isMaxLength(64)),
});
export const MindSnapshot = Schema.Struct({
  batchIds: Schema.optionalKey(Schema.Array(Id).check(Schema.isMaxLength(48))),
  learning: Schema.optionalKey(Schema.Boolean),
  recent: Schema.optionalKey(Schema.Array(MindActivity)),
  items: Schema.optionalKey(Schema.Array(MindItem)),
  staleTopics: Schema.optionalKey(Schema.Array(Schema.Literals(subjects))),
  obsoleteTopics: Schema.optionalKey(Schema.Array(Schema.Literals(subjects))),
  noteStale: Schema.optionalKey(Schema.Boolean),
  preferences: Schema.optionalKey(MindPreferences),
  history: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Id, at: Schema.String, summary: Schema.String })),
  ),
  profile: MindProfile,
  suggestion: Schema.NullOr(MindSuggestion),
  facts: Schema.Array(
    Schema.Struct({ source: Schema.String, summary: Schema.String, topics: Schema.String }),
  ),
  fingerprint: Schema.String,
  revision: Schema.String,
  library: MindLibrary,
});
export type MindSnapshot = typeof MindSnapshot.Type;
export class MindError extends Schema.TaggedError<MindError>()("MindError", {
  detail: Schema.String,
}) {
  override get message() {
    return this.detail;
  }
}
