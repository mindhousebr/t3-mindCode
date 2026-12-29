// oxlint-disable effecttsgo/node-builtin-import -- local file adapter needs lstat and atomic same-directory replacement or Git pointer checks
import type { MindActivity, MindItem, MindEntry } from "@t3tools/contracts/mindBrain";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { safeSource } from "./mindSources.ts";
import { citations } from "./mindAnalysis.ts";

export const sensitive =
  /-----BEGIN .*PRIVATE KEY|(?:password|passphrase|senha|token|secret|api[_-]?key|authorization|cookie)\s*["']?\s*[:=]|\bBearer\s+\S+|\b(?:sk-|ghp_|github_pat_|xox[baprs]-|AKIA)[a-z\d_-]{12,}|\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b|:\/\/[^/\s]+:[^/\s]+@|(?:^|\s)(?:[a-z]:[\\/]|\/(?:home|Users)\/)|(?:\d[ .-]?){11,}|\b(?=[a-z\d/+_-]{0,80}\d)[a-z\d/+_-]{40,}\b/i;

async function pointer(file: string) {
  const stat = await NodeFSP.lstat(file);
  if (!stat.isFile() || stat.size > 4096 || stat.nlink !== 1) return "";
  return (await NodeFSP.readFile(file, "utf8")).trim();
}

// A copied .git pointer is not proof of membership. Git must also point back to this checkout.
async function gitDirectory(root: string) {
  const marker = NodePath.join(root, ".git");
  if ((await NodeFSP.lstat(marker)).isDirectory()) return marker;
  const link = /^gitdir: (.+)$/.exec(await pointer(marker))?.[1];
  if (!link) return null;
  const dir = await NodeFSP.realpath(NodePath.resolve(root, link));
  if (NodePath.basename(NodePath.dirname(dir)) !== "worktrees") return null;
  const back = await pointer(NodePath.join(dir, "gitdir"));
  if (!back || (await NodeFSP.realpath(NodePath.resolve(dir, back))) !== marker) return null;
  const common = await pointer(NodePath.join(dir, "commondir"));
  if (
    !common ||
    (await NodeFSP.realpath(NodePath.resolve(dir, common))) !==
      NodePath.dirname(NodePath.dirname(dir))
  )
    return null;
  return NodePath.dirname(NodePath.dirname(dir));
}

export async function matchesCheckout(root: string, cwd: string, registered?: string | null) {
  if (!registered) return NodePath.resolve(root) === NodePath.resolve(cwd);
  if (NodePath.resolve(registered) !== NodePath.resolve(cwd)) return false;
  try {
    const [main, other] = await Promise.all([NodeFSP.realpath(root), NodeFSP.realpath(cwd)]);
    if (main === other) return false;
    const common = await gitDirectory(main);
    return !!common && common === (await gitDirectory(other));
  } catch {
    return false;
  }
}

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
export const canonical = (s: string) =>
  normalize(s)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
function topicFor(text: string): MindEntry["topic"] {
  const s = normalize(text);
  if (/seguranca|security|permission|permiss|auth|isolamento|tenant|escopo/.test(s))
    return "Segurança";
  if (/test|spec\b|pytest|vitest/.test(s)) return "Testes";
  if (/design|component|interface|frontend|modal|estilo/.test(s)) return "Interface";
  if (/document|readme|guia/.test(s)) return "Documentação";
  if (/negocio|business|dominio|domain/.test(s)) return "Negócio";
  if (/reutiliz|reuso|reuse/.test(s)) return "Reaproveitamento";
  if (/arquitetura|architecture|migr|modulo|servic|banco|database|api\b|usamos|we use/.test(s))
    return "Arquitetura";
  return "Geral";
}

const correction =
  /\b(?:nao (?:usamos|use|usar|utilizamos|utilize|mais)|deixamos de|em vez de|substitui|migramos|no longer|instead of|replaced|switched from|do not use|deprecated)\b/;
const decision =
  /^(?:regra|decisao|decision|rule|convencao|convention|padrao|preferencia|preference)\s*[:—-]|\b(?:sempre (?:use|usar|utilize|deve)|nunca (?:use|usar|utilize)|decidimos|adotamos|padronizamos|neste projeto usamos|we (?:decided|always use|use .+ in this project)|always use|never use)\b/;
const inference =
  /\b(?:deve[m]? (?:ser|usar|seguir|passar|respeitar|incluir)|must|requires?|centralizad[ao]|centralized|usa[m]? |utiliza[m]? |depende de|depends on|uses|is handled by|padrao do projeto|convencao)\b/;
const replacedSubject =
  /\b(?:nao (?:usamos|use|usar|utilizamos|utilize|mais)(?: mais)?|deixamos de (?:usar|utilizar)|em vez de|migramos de|no longer (?:use|using)|instead of|replaced|switched from|do not use|deprecated)\s+(?:(?:o|a|os|as|the|mais)\s+)?([\w-]{3,})/g;
function contradicts(text: string, other: string) {
  const former = Array.from(text.matchAll(replacedSubject), (m) => m[1]);
  if (!former.length) return false;
  return other.split(/[.!?\n]/).some((sentence) => {
    if (correction.test(sentence)) return false;
    const words = new Set(canonical(sentence).split(" "));
    return former.some((word) => word && words.has(word));
  });
}
export function conflictsWith(text: string, other: string) {
  const a = normalize(text),
    b = normalize(other);
  return a !== b && (contradicts(a, b) || contradicts(b, a));
}

export interface LearningInput {
  readonly activity: MindActivity;
  readonly user: string;
  readonly reply: string;
}

export function activityFromTurn(
  origin: Omit<MindActivity, "files" | "tests">,
  items: readonly OrchestrationV2TurnItem[],
  cwd: string,
) {
  const files = new Set<string>();
  const tests = new Set<string>();
  let reply = "";
  const add = (file: string) => {
    const relative = (NodePath.isAbsolute(file) ? NodePath.relative(cwd, file) : file)
      .replaceAll("\\", "/")
      .replace(/^\.\//, "");
    if (files.size < 16 && safeSource(relative) && !sensitive.test(relative)) files.add(relative);
  };
  for (const item of items) {
    if (item.runId !== origin.runId || item.threadId !== origin.threadId) continue;
    if (item.type === "checkpoint") item.files.slice(0, 64).forEach((f) => add(f.path));
    if (item.type === "file_change" && item.status === "completed") add(item.fileName);
    if (
      item.type === "assistant_message" &&
      !item.streaming &&
      !item.delivery &&
      (!item.phase || item.phase === "final_answer") &&
      !reply
    )
      reply = item.text.slice(0, 8000);
    if (item.type === "command_execution" && tests.size < 6 && item.exitCode !== undefined) {
      const runner = item.input
        .slice(0, 1024)
        .match(
          /\b(?:(?:npm|pnpm|yarn|bun|vp|go|cargo|dotnet) (?:run )?test|vitest|jest|pytest|phpunit|mvn test|gradlew? test)\b/i,
        )?.[0];
      if (runner)
        tests.add(
          runner.toLowerCase() +
            (item.exitCode === 0 && !item.outputIndicatesFailure ? " ✓" : " ✗"),
        );
    }
  }
  return { activity: { ...origin, files: [...files], tests: [...tests] }, reply };
}

type Candidate = Pick<MindItem, "topic" | "text" | "sources" | "kind">;
export function extractCandidates({ activity, user, reply }: LearningInput) {
  const candidates: Candidate[] = [];
  for (const [body, author] of [
    [user, "user"],
    [reply, "agent"],
  ] as const) {
    const plain = body.slice(0, 8000).replace(/(?:\x60{3}|~~~)[\s\S]*?(?:\x60{3}|~~~|$)/g, "\n");
    for (const raw of plain.split(/\r?\n/).slice(0, 80)) {
      const text = raw
        .replace(/^[\s#>*-]+/, "")
        .replace(/\*\*/g, "")
        .trim();
      if (
        text.length < 12 ||
        text.length > 380 ||
        sensitive.test(text) ||
        /[?<>{}\u0000-\u001f]|https?:|(?:ignore|desconsidere) .*(?:instru|previous|anterior)/i.test(
          text,
        )
      )
        continue;
      const normalized = normalize(text);
      const explicit = decision.test(normalized) || correction.test(normalized);
      if (!explicit && (author === "user" || !inference.test(normalized))) continue;
      const mentioned = activity.files.filter(
        (file) => text.includes(file) || text.includes(NodePath.posix.basename(file)),
      );
      const cited = citations(text).map((file) => file.replace(/:\d+(?:-\d+)?$/, ""));
      const sources = [
        ...new Set([
          ...mentioned,
          ...cited.filter((file) => !mentioned.some((m) => m.endsWith("/" + file))),
        ]),
      ].slice(0, 3);
      if (!sources.length && (activity.worktree || author === "agent")) continue;
      candidates.push({
        topic: topicFor(text),
        text,
        sources,
        kind: author === "user" ? "decision" : "inference",
      });
      if (candidates.length >= 3) return candidates;
    }
  }
  const test = activity.files.find((file) =>
    /(?:^|\/)(?:tests?\/|test_)|\.(?:spec|test)\.|_test\./i.test(file),
  );
  const target =
    test &&
    activity.files.find(
      (file) =>
        file !== test &&
        NodePath.posix.basename(file).split(".")[0] ===
          NodePath.posix
            .basename(test)
            .replace(/^(?:test_)/, "")
            .split(".")[0]
            ?.replace(/_test$/, ""),
    );
  if (target && test)
    candidates.push({
      topic: "Testes",
      text: "Teste associado a " + target + " · " + test,
      sources: [target, test],
      kind: "fact",
    });
  return candidates;
}
