import type { MindSnapshot } from "@t3tools/contracts/mindBrain";

const aliases = new Map(
  (
    [
      [
        "interface",
        "ui ux frontend design layout visual screen screens tela telas painel admin administrativo dashboard modal formulario formularios form forms",
      ],
      ["architecture", "arquitetura architectural"],
      ["contract", "contrato contracts contratos openapi swagger"],
      ["docs", "doc documentacao documentation"],
      ["guide", "guia guias guides instructions instrucoes"],
      ["migration", "migrate migracao migrations migracoes"],
      ["operations", "operacoes deployment deploy runbook runbooks"],
      ["public", "publico publica cidadao"],
      ["security", "seguranca permissions permission permissao permissoes"],
      ["test", "tests testing teste testes spec specs"],
    ] as const
  ).flatMap(([topic, words]) => words.split(" ").map((word) => [word, topic] as const)),
);

const ignoredWords = new Set(
  "a an and as at com da das de do dos e em for from in na nas no nos of o os para por que src the to um uma with".split(
    " ",
  ),
);

const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function words(text: string) {
  const splitCamelCase = text
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2");
  const tokens = normalize(splitCamelCase).match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(tokens.filter((word) => word.length > 1 && !ignoredWords.has(word)));
}

function overlap(terms: Set<string>, query: Set<string>, related: Set<string>, weight: number) {
  let score = 0;
  for (const term of terms) {
    if (query.has(term)) score += weight;
    else if (related.has(aliases.get(term) ?? term)) score += 2;
  }
  return score;
}

export function selectFacts(facts: MindSnapshot["facts"], task: string) {
  const text = task.slice(0, 6000);
  const query = words(text);
  const related = new Set([...query].map((word) => aliases.get(word) ?? word));
  const references = new Set(
    (normalize(text).match(/[\p{L}\p{N}_@./-]+/gu) ?? []).map((part) => part.replace(/^\.\//, "")),
  );
  const ranked = facts.slice(0, 128).map((fact) => {
    const parts = fact.source.slice(0, 240).split("/");
    const name = parts.pop() ?? "";
    const topics = words(fact.topics.slice(0, 300));
    const score =
      (references.has(normalize(fact.source)) ? 24 : 0) +
      overlap(words(name.replace(/\.[^.]+$/, "")), query, related, 7) +
      overlap(words(parts.join(" ")), query, related, 4) +
      overlap(topics, query, related, 3);
    return { fact, score, topics, root: parts.length === 0 };
  });
  const relevant = ranked
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score);
  const stack =
    ranked.find(({ topics, root }) => root && topics.has("stack")) ??
    ranked.find(({ topics }) => topics.has("stack"));
  const guide = ranked.find(
    ({ topics, root }) => root && (topics.has("guide") || topics.has("geral")),
  );
  return [...new Set([...relevant, stack, guide])]
    .filter((entry) => entry !== undefined)
    .slice(0, 7)
    .map(({ fact }) => `${fact.source.slice(0, 240)} (${fact.summary.slice(0, 200)})`);
}
