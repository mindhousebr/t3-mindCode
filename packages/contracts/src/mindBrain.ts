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
] as const;
export const MindEntry = Schema.Struct({
  topic: Schema.Literals(subjects),
  text: Schema.String.check(Schema.isMaxLength(1200)),
  sources: Schema.Array(Schema.String.check(Schema.isMaxLength(240))).check(Schema.isMaxLength(6)),
});
export type MindEntry = typeof MindEntry.Type;
export const MindProfile = Schema.Struct({
  enabled: Schema.Boolean,
  entries: Schema.optionalKey(Schema.Array(MindEntry).check(Schema.isMaxLength(8))),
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
export const MindWrite = Schema.Struct({
  projectId: ProjectId,
  revision: Schema.String.check(Schema.isMaxLength(64)),
  change: Schema.Union([
    Schema.Struct({ type: Schema.Literal("profile"), profile: MindProfile }),
    Schema.Struct({ type: Schema.Literal("practice"), key: Practice, approved: Schema.Boolean }),
    Schema.Struct({ type: Schema.Literal("forget") }),
    Schema.Struct({ type: Schema.Literal("capture"), threadId: ThreadId, runId: RunId }),
    Schema.Struct({ type: Schema.Literal("approve") }),
    Schema.Struct({ type: Schema.Literal("remove"), topic: Schema.Literals(subjects) }),
    Schema.Struct({ type: Schema.Literal("discard") }),
  ]),
});
export type MindWrite = typeof MindWrite.Type;
export const MindSuggestion = Schema.Struct({
  entries: Schema.optionalKey(Schema.Array(MindEntry).check(Schema.isMaxLength(8))),
  note: Schema.String.check(Schema.isMaxLength(9600)),
  fingerprint: Schema.String.check(Schema.isMaxLength(64)),
});
export const MindSnapshot = Schema.Struct({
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
