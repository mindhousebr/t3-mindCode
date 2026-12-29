import {
  mindDiagnosisPrefix,
  maxMindDiagram,
  maxMindNote,
  subjects,
  type MindDiagrams,
  type MindEntry,
} from "@t3tools/contracts/mindBrain";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import type { ProjectId, RunId } from "@t3tools/contracts/baseSchemas";
import { safeSource, sourceDigests } from "./mindSources.ts";

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
function category(name: string) {
  const value = normalize(name);
  if (/fluxograma|diagrama|mermaid/.test(value)) return "Fluxograma";
  if (/interface|front.?end|\bui\b|\bux\b|visual|design/.test(value)) return subjects[1];
  if (/arquitetura|estrutura|modulos/.test(value)) return subjects[0];
  if (/negocio|dominio/.test(value)) return subjects[2];
  if (/seguranca|permiss/.test(value)) return subjects[3];
  if (/reuso|reaproveit|reutiliza/.test(value)) return subjects[4];
  if (/testes?|qualidade/.test(value)) return subjects[5];
  if (/documentacao/.test(value)) return subjects[6];
  return subjects[7];
}
export const isMindDiagnosis = (text: string) =>
  text.startsWith(mindDiagnosisPrefix) || /^Mind Brain — diagnóstico do projeto atual/.test(text);
export function completedDiagnosis(
  p: OrchestrationV2ThreadProjection,
  projectId: ProjectId,
  runId: RunId,
) {
  const t = p.thread;
  if (
    t.projectId !== projectId ||
    t.deletedAt ||
    t.archivedAt ||
    t.delegatedFrom ||
    t.worktreePath ||
    t.lineage.parentThreadId
  )
    return null;
  const run = p.runs.at(-1);
  if (run?.id !== runId || run.status !== "completed") return null;
  const first = p.messages.find((m) => m.role === "user");
  if (!first || !isMindDiagnosis(first.text)) return null;
  const last = p.messages.findLast(
    (m) => m.role === "assistant" && m.runId === runId && !m.streaming,
  );
  const item = p.turnItems.findLast(
    (m) => m.type === "assistant_message" && m.runId === runId && !m.streaming && !m.delivery,
  );
  const text = (last?.text || (item?.type === "assistant_message" ? item.text : "")).trim();
  const section = text.match(/\[FICHA_MIND\]([\s\S]*?)\[\/FICHA_MIND\]/i)?.[1]?.trim();
  if (section && section.length <= maxMindNote) {
    if (!first.text.includes("Foco solicitado: Fluxograma")) return section;
    // Focused analysis may only replace the visual section, even if the model adds headings.
    const flow = section
      .split(/(?=^##[ \t]+)/m)
      .find((part) => /^##[ \t]+Fluxograma\s*$/im.test(part));
    return flow && /^(?:`{3}|~{3})\s*mermaid\s*$/im.test(flow) ? flow.trim() : null;
  }
  if (first.text.includes("Foco solicitado: Fluxograma")) return null;
  // An incomplete or oversized response must never be truncated into a legacy proposal.
  if (/\[\/?FICHA_MIND\]|^`{3}mermaid/im.test(text)) return null;
  // Older drafts lacked the markers. Only consider concrete, evidenced findings, never a question.
  if (
    !text ||
    text.endsWith("?") ||
    text.length < 70 ||
    !/[\w/-]+\.(?:tsx?|md|vue|js|css|scss|json)\b/i.test(text)
  )
    return null;
  const focus = first.text.match(/Foco solicitado:\s*([^\n]+)/)?.[1] ?? "";
  const topic = category(focus);
  return ((topic !== "Geral" ? "## " + topic + "\n" : "") + text).slice(0, maxMindNote);
}
export function citations(text: string) {
  return [
    ...new Set(
      text.match(
        /(?:[\w@()[\].-]+\/)*[\w@()[\].-]+\.(?:tsx?|jsx?|vue|md|css|scss|html|json|prisma|py|java|php|go|rs|sql|ya?ml|toml|rb|kt|cs|swift|gradle|dart|c|cpp|h|sh|xml|mod|txt)\b(?::\d+(?:-\d+)?)?/gi,
      ) ?? [],
    ),
  ]
    .filter(safeSource)
    .slice(0, 6);
}
export async function splitDiagnosis(rootPath: string, note: string): Promise<MindEntry[]> {
  const entries = new Map<MindEntry["topic"], string>();
  const diagrams: { modules?: string; request?: string } = {};
  const lines = note.replaceAll("\r", "").split("\n");
  let topic: MindEntry["topic"] = "Geral";
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const fence = line.trim().match(/^(`{3,}|~{3,})\s*mermaid\s*$/i);
    if (fence) {
      const start = ++index;
      while (index < lines.length && lines[index]!.trim() !== fence[1]) index++;
      const source = lines.slice(start, index).join("\n").trim();
      const kind: keyof MindDiagrams | undefined =
        /^(?:flowchart|graph)\s+(?:TB|TD|BT|LR|RL)\b/i.test(source)
          ? "modules"
          : /^sequenceDiagram\b/i.test(source)
            ? "request"
            : undefined;
      if (index === lines.length || source.length > maxMindDiagram || !kind || diagrams[kind]) {
        throw new Error("Diagrama Mermaid incompleto, duplicado, desconhecido ou muito longo.");
      }
      diagrams[kind] = source;
      if (!entries.has("Fluxograma")) entries.set("Fluxograma", "");
      continue;
    }
    // Diagram captions such as "### Módulos" must not start a new architecture entry.
    const header =
      topic === "Fluxograma" && !/^##[ \t]+/.test(line)
        ? null
        : line.match(
            /^\s*(?:#{1,5}\s*|\*\*)(?:\d+[.)]\s*)?([^:*#]{2,64})(?:\*\*)?\s*(?::|$)\s*(.*)/,
          );
    if (header && category(header[1]!) !== "Geral") {
      topic = category(header[1]!);
      if (!header[2]) continue;
    }
    const value = (header && category(header[1]!) !== "Geral" ? header[2] : line)?.trim();
    if (value) entries.set(topic, ((entries.get(topic) ?? "") + "\n" + value).trim());
  }
  const drafts = [...entries].map(([topic, body]) => {
    const text = body.slice(0, 1200);
    return {
      topic,
      text,
      sources: citations(text),
      ...(topic === "Fluxograma" && (diagrams.modules || diagrams.request) ? { diagrams } : {}),
    };
  });
  const valid = await sourceDigests(
    rootPath,
    drafts.flatMap((entry) => entry.sources),
  );
  return drafts.map((entry) => ({
    ...entry,
    sources: entry.sources.filter((source) => Object.hasOwn(valid, source)),
  }));
}
