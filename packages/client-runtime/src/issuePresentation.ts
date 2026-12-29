import type {
  IssueDetail,
  KanbanCardFields,
  IssueEvent,
  IssueSummary,
  ThreadIssueLink,
} from "@t3tools/contracts/issue";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

type IssueScopeFields = Pick<IssueDetail, "scope" | "scopeName">;
type IssueKeyFields = IssueScopeFields & Pick<IssueDetail, "displayKey">;

export function issueScopeLabel({ scope, scopeName }: IssueScopeFields) {
  return scopeName ?? scope;
}

export function kanbanAvatar(id: string, name: string) {
  const initials = name
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !/^(d[aeo]s?|e)$/iu.test(word))
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase();
  let value = 0;
  for (const char of id) value = (value * 31 + char.charCodeAt(0)) % 100003;
  return { initials, hue: (value % 12) * 30 };
}

export function kanbanCardPresentation(entry: IssueSummary) {
  const name = entry.scopeName ?? entry.scope;
  return {
    name,
    ...kanbanAvatar(entry.scope, name),
    code: `MIN-${entry.key.padStart(2, "0")}`,
    title: entry.title.replace(/^#+\s+/u, ""),
  };
}

/** Older Mind Code servers send the generated card sections as a single Markdown body. */
export function kanbanDetails(detail: IssueDetail) {
  if (detail.kanban) return detail.kanban;
  const sections = detail.body.split(
    /(?:^|\n\n)## (?=Subtarefas\n|Checklist\n|Detalhes do cartão\n|Anexos \(abra no Kanban\)\n)/u,
  );
  const fields: KanbanCardFields = { description: sections[0] ?? "" };
  const files: string[] = [];
  let values = fields;
  for (const section of sections.slice(1)) {
    const [name, ...lines] = section.split("\n");
    const items = lines.filter(Boolean);
    const tasks = items.map((line) => /^- \[([ x])\] (.+)$/u.exec(line));
    if ((name === "Subtarefas" || name === "Checklist") && tasks.every((match) => !!match)) {
      values =
        name === "Subtarefas"
          ? {
              ...values,
              subtasks: tasks.map((match) => ({ title: match[2]!, done: match[1] === "x" })),
            }
          : {
              ...values,
              checklist: tasks.map((match) => ({ text: match[2]!, done: match[1] === "x" })),
            };
    } else if (name === "Anexos (abra no Kanban)" && items.every((line) => line.startsWith("- "))) {
      files.push(...items.map((line) => line.slice(2)));
    } else if (
      name === "Detalhes do cartão" &&
      items.every((line) => /^- \*\*(?:Prazo|Prioridade|Categoria):\*\* /u.test(line))
    ) {
      const facts = Object.fromEntries(items.map((line) => line.slice(4).split(":** ")));
      values = { ...values, priority: facts.Prioridade, due: facts.Prazo, label: facts.Categoria };
    } else
      values = {
        ...values,
        description: [values.description, "## " + section].filter(Boolean).join("\n\n"),
      };
  }
  return { fields: values, files, activity: [] };
}

export function issueEditField(detail: IssueDetail | null | undefined, isTitle: boolean) {
  const card = detail?.kanban;
  return {
    original: !detail
      ? null
      : isTitle
        ? detail.title
        : card
          ? (card.fields.description ?? "")
          : detail.body,
    maxLength: card ? (isTitle ? 240 : 30000) : isTitle ? 1024 : 65536,
    patch: (value: string) =>
      card
        ? { kanban: isTitle ? { title: value.trim() } : { description: value } }
        : isTitle
          ? { title: value.trim() }
          : { body: value },
  };
}

/** A team key already includes its scope, while an issue number needs its repository. */
export function issueKeyIncludesScope({ scope, displayKey }: IssueKeyFields) {
  return displayKey.startsWith(`${scope}-`);
}

export function issueDisplayKey(issue: IssueKeyFields) {
  return issueKeyIncludesScope(issue)
    ? issue.displayKey
    : `${issueScopeLabel(issue)} ${issue.displayKey}`;
}

/** iOS fits a choice on one line, so the repository shows only when the issues are from several. */
export function issueChoiceLabels(issues: ReadonlyArray<ThreadIssueLink>) {
  const sameScope = issues.every((issue) => issue.scope === issues[0]?.scope);
  return issues.map(
    (issue) => `${sameScope ? issue.displayKey : issueDisplayKey(issue)} · ${issue.title}`,
  );
}

/** "completed" → "Completed"; a reason the tracker spells with a dash reads as words. */
function issueCloseReasonLabel(reason: string): string {
  const words = reason.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function issueEventSentence(event: IssueEvent, resolve: M = mSource): string {
  switch (event.kind) {
    case "closed":
      return event.detail
        ? resolve(
            msg`closed this as ${{ reason: issueCloseReasonLabel(event.detail).toLowerCase() }}`,
          )
        : resolve(msg("closed this"));
    case "reopened":
      return resolve(msg("reopened this"));
    case "labeled":
      return event.detail
        ? resolve(msg`added the ${{ label: event.detail }} label`)
        : resolve(msg("added a label"));
    case "unlabeled":
      return event.detail
        ? resolve(msg`removed the ${{ label: event.detail }} label`)
        : resolve(msg("removed a label"));
    case "assigned":
      return event.detail
        ? resolve(msg`assigned ${{ person: event.detail }}`)
        : resolve(msg("assigned someone"));
    case "unassigned":
      return event.detail
        ? resolve(msg`unassigned ${{ person: event.detail }}`)
        : resolve(msg("unassigned someone"));
    case "renamed":
      return event.detail
        ? resolve(msg`renamed this to “${{ title: event.detail }}”`)
        : resolve(msg("renamed this"));
    case "referenced":
      return event.detail
        ? resolve(msg`referenced this from ${{ source: event.detail }}`)
        : resolve(msg("referenced this"));
    case "state-changed":
      return event.detail
        ? resolve(msg`moved this to ${{ state: event.detail }}`)
        : resolve(msg("changed the state"));
  }
}

/**
 * What the viewer may do to an issue here: the client's write scope, the issue being inside a
 * project's scope, what the tracker can do at all, and what it grants this account.
 */
export function issueWriteAccess(detail: IssueDetail, canWrite: boolean, resolve: M = mSource) {
  const blocked = !canWrite
    ? resolve(msg("Writing to this tracker needs the source-control write scope."))
    : !detail.writable
      ? resolve(msg("This issue is outside every project's own scope, so it is read-only here."))
      : null;
  const place =
    blocked === null && detail.viewerPermissions.setState ? detail.kanban?.placement : undefined;
  const may = (capability: boolean, permission: boolean) =>
    blocked === null && capability && permission;
  return {
    blocked,
    comment: may(detail.capabilities.comment, detail.viewerPermissions.comment),
    edit: may(detail.capabilities.edit, detail.viewerPermissions.edit),
    cardMoves: place
      ? [
          ...(place.position > 0
            ? [
                {
                  title: resolve(msg("Move up")),
                  placement: { columnId: place.columnId, position: place.position - 1 },
                },
              ]
            : []),
          ...(place.position + 1 < place.count
            ? [
                {
                  title: resolve(msg("Move down")),
                  placement: { columnId: place.columnId, position: place.position + 1 },
                },
              ]
            : []),
        ]
      : [],
    kanbanEdit: blocked === null && detail.tracker === "kanban" && !!detail.kanban,
    labels: may(detail.capabilities.labels, detail.viewerPermissions.labels),
    assignees: may(detail.capabilities.assignees, detail.viewerPermissions.assignees),
    react: blocked === null && detail.capabilities.reactions,
    /** The states the issue can move to; empty when the viewer may not move it. */
    states: may(true, detail.viewerPermissions.setState)
      ? detail.states.filter((state) => state.name !== detail.state.name)
      : [],
  };
}
