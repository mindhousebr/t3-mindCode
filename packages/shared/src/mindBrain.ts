import type { MindSnapshot } from "@t3tools/contracts/mindBrain";
const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
export function selectFacts(facts: MindSnapshot["facts"], task: string) {
  const query = normalize(task.slice(0, 6000));
  const portal = /\b(portal|publico|cidadao)\b/.test(query);
  const admin = /\b(admin|administrativo|painel|dashboard)\b/.test(query);
  const both = facts.some((f) => f.source.endsWith("portal-systemdesign.md"));
  return facts
    .flatMap((f) => {
      if (both && f.source === "front/systemdesign.md" && (!admin || portal)) return [];
      if (f.source.endsWith("portal-systemdesign.md") && (!portal || admin)) return [];
      const score =
        f.topics === "stack"
          ? 2
          : f.topics === "geral"
            ? 1
            : f.topics.split(" ").filter((k) => query.includes(k)).length * 4;
      return score ? [{ score, source: f.source, summary: f.summary }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 7)
    .map((f) => f.source + " — " + f.summary);
}
