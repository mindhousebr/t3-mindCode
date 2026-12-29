import type { MindSnapshot, MindEntry } from "@t3tools/contracts/mindBrain";

const terms = (s: string) =>
  new Set(
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .match(/[a-z0-9]{3,}/g)
      ?.filter((t) => !/^(?:para|com|por|que|dos|das|uma|the|and|for|this|with|src)$/.test(t)),
  );

export function selectKnowledge(
  data: Pick<MindSnapshot, "profile" | "staleTopics" | "obsoleteTopics" | "items">,
  task: string,
) {
  const query = terms(task.slice(0, 6000));
  const entries: MindEntry[] = [
    ...(data.profile.entries ?? []).filter(
      (entry) =>
        !data.staleTopics?.includes(entry.topic) && !data.obsoleteTopics?.includes(entry.topic),
    ),
    ...(data.items ?? []).filter(
      (item) => item.status === "approved" && !item.stale && !item.blocked,
    ),
  ];
  let budget = 4500;
  return entries
    .map(({ topic, text, sources }) => {
      const words = terms([topic, text, ...sources].join(" "));
      let score = topic === "Segurança" ? 3 : topic === "Arquitetura" || topic === "Geral" ? 1 : 0;
      for (const term of query) if (words.has(term)) score += 4;
      return { score, entry: { topic, text, sources } };
    })
    .sort((a, b) => b.score - a.score)
    .filter(({ entry, score }, index) => {
      if (
        index >= 10 ||
        (query.size > 0 && score === 0 && index >= 4) ||
        entry.text.length > budget
      )
        return false;
      budget -= entry.text.length;
      return true;
    })
    .map((row) => row.entry);
}
