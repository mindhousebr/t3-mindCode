import { kanbanCardPresentation, kanbanDetails } from "@t3tools/client-runtime/issue-presentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  IssueComment,
  IssueDetail,
  IssueRef,
  KanbanCardFields,
} from "@t3tools/contracts/issue";
import { T, useGT } from "gt-react";
import {
  CalendarIcon,
  CheckIcon,
  CircleUserRoundIcon,
  ExternalLinkIcon,
  HistoryIcon,
  LayersIcon,
  MessageSquareIcon,
  PaperclipIcon,
  PencilIcon,
  PlusIcon,
  TagIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useAtomCommand } from "~/state/use-atom-command";
import { PullRequestMarkdown } from "../pullRequest/PullRequestMarkdown";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { PullRequestActorLabel } from "../pullRequest/pullRequestPresentation";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { RelativeTime } from "../RelativeTime";

function TaskList({
  title,
  addLabel,
  items,
  onAdd,
  onChange,
  limit,
  editable,
}: {
  title: string;
  addLabel: string;
  items: readonly {
    id?: string | undefined;
    title: string;
    done: boolean;
    due?: string | null | undefined;
  }[];
  onAdd: (text: string) => void;
  onChange: (index: number, done: boolean | null) => void;
  limit: number;
  editable: boolean;
}) {
  const gt = useGT();
  const [text, setText] = useState<string | null>(null);
  return (
    <section className="grid gap-2">
      <h3 className="text-lg font-semibold">{title}</h3>
      {items.map((item, index) => (
        <div key={item.id ?? index} className="flex items-center gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
            <Checkbox
              checked={item.done}
              disabled={!editable}
              onCheckedChange={(done) => onChange(index, done)}
            />
            <span
              className={
                item.done ? "wrap-anywhere text-muted-foreground line-through" : "wrap-anywhere"
              }
            >
              {item.title}
            </span>
          </label>
          {item.due ? <time className="text-xs text-muted-foreground">{item.due}</time> : null}
          {editable ? (
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Remove ${{ item: item.title }}`}
              onClick={() => onChange(index, null)}
            >
              <XIcon />
            </Button>
          ) : null}
        </div>
      ))}
      {editable && items.length < limit ? (
        <div>
          {text === null ? (
            <Button variant="outline" size="sm" onClick={() => setText("")}>
              <PlusIcon />
              {addLabel}
            </Button>
          ) : (
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (text.trim()) {
                  onAdd(text.trim());
                  setText(null);
                }
              }}
            >
              <Input
                aria-label={addLabel}
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={240}
              />
              <Button type="submit" size="sm" disabled={!text.trim()}>
                {addLabel}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Cancel`}
                onClick={() => setText(null)}
              >
                <XIcon />
              </Button>
            </form>
          )}
        </div>
      ) : null}
      {!items.length && !editable ? (
        <span className="text-sm text-muted-foreground">{gt`None`}</span>
      ) : null}
    </section>
  );
}

export function KanbanCardDetail({
  environmentId,
  reference,
  detail,
  cwd,
  writable,
  stateControl,
  assignees,
  comments,
  older,
  composer,
  openSource,
}: {
  environmentId: EnvironmentId;
  reference: IssueRef;
  detail: IssueDetail;
  cwd: string;
  writable: boolean;
  stateControl: ReactNode;
  assignees: ReactNode;
  comments: readonly IssueComment[];
  older: ReactNode;
  composer: ReactNode;
  openSource: (event: MouseEvent<HTMLElement>) => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { name, code, title } = kanbanCardPresentation(detail);
  const { fields, files, activity } = kanbanDetails(detail);
  const [history, setHistory] = useState(false);
  const [draft, setDraft] = useState<KanbanCardFields>({});
  const [tags, setTags] = useState<string[] | null>(null);
  const [tag, setTag] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const update = useAtomCommand(issueEnvironment.update, { reportFailure: false });
  const editable = writable && !!detail.kanban;
  const merged = { ...fields, ...draft };
  const labels = tags ?? detail.labels.map((label) => label.name);
  const canLabel = writable && detail.capabilities.labels && detail.viewerPermissions.labels;
  const canAdd =
    !!tag.trim() &&
    labels.length < 12 &&
    !labels.some((label) => label.toLowerCase() === tag.trim().toLowerCase());
  const addTag = () => {
    if (canAdd) {
      setTags([...labels, tag.trim()]);
      setTag("");
    }
  };
  const subtasks = merged.subtasks ?? [];
  const checklist = merged.checklist ?? [];
  const dirty = !!Object.keys(draft).length || tags !== null;
  const reset = () => {
    setDraft({});
    setTags(null);
    setEditing(false);
    setTag("");
  };
  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    const result = await update({
      environmentId,
      input: {
        ...reference,
        ...(Object.keys(draft).length
          ? {
              kanban: {
                ...draft,
                ...(draft.title === undefined ? {} : { title: draft.title.trim() }),
              },
            }
          : {}),
        ...(tags ? { labels: tags } : {}),
      },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`The issue could not be updated`,
        description: readableFailure(squashAtomCommandFailure(result), gt`The tracker refused it.`),
      });
      return;
    }
    refreshIssueLists(environmentId);
    reset();
  };
  const priorities = {
    low: gt`Low`,
    normal: gt`Normal`,
    high: gt`High priority`,
    urgent: gt`Urgent`,
  };
  const author = detail.author?.name ?? detail.author?.login;
  const date = new Intl.DateTimeFormat(locale).format(new Date(detail.createdAt));
  const fieldClass = "flex items-center gap-2 text-xs font-medium text-muted-foreground";
  const selectClass =
    "h-9 w-full rounded-lg border bg-background px-2 text-sm disabled:bg-transparent";
  const renderMarkdown = (text: string) => (
    <PullRequestMarkdown text={text} cwd={cwd} environmentId={environmentId} threadRef={null} />
  );
  const by = author ? gt`Created by ${{ author }}` : gt`Created`;
  return (
    <div className="grid min-w-0 gap-6 pb-10 @4xl/issue-list:grid-cols-[minmax(0,1fr)_18rem] @4xl/issue-list:gap-10 @6xl/issue-list:gap-16">
      <div className="flex min-w-0 flex-col gap-6">
        <header className="flex flex-col gap-3 border-b pb-6">
          <div className="flex items-center justify-between gap-2">
            <div className="truncate text-xs font-semibold tracking-wide text-primary uppercase">
              {name} · {code}
            </div>
            {editable && !editing ? (
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={gt`Edit`}
                onClick={() => setEditing(true)}
              >
                <PencilIcon />
              </Button>
            ) : null}
          </div>
          {editing ? (
            <Input
              aria-label={gt`Title`}
              value={merged.title ?? title}
              disabled={saving}
              maxLength={240}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          ) : (
            <h2
              dir="auto"
              className="text-2xl leading-tight font-bold tracking-tight wrap-anywhere @3xl/issue-list:text-4xl"
            >
              {title}
            </h2>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <CircleUserRoundIcon className="size-4" />
            {by}
            <time dateTime={detail.createdAt}>{date}</time>
          </div>
        </header>
        <section className="min-h-20 space-y-3">
          <h3 className="text-lg font-semibold">
            <T>Description</T>
          </h3>
          {editing ? (
            <Textarea
              aria-label={gt`Description`}
              value={merged.description ?? ""}
              rows={6}
              maxLength={30000}
              disabled={saving}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          ) : (
            renderMarkdown(
              merged.description?.trim() ? merged.description : gt`_No description provided._`,
            )
          )}
        </section>
        <TaskList
          title={gt`Subtasks`}
          addLabel={gt`Add subtask`}
          items={subtasks}
          limit={50}
          editable={editable && !saving}
          onAdd={(title) => setDraft({ ...draft, subtasks: [...subtasks, { title, done: false }] })}
          onChange={(index, done) =>
            setDraft({
              ...draft,
              subtasks: subtasks.flatMap((task, i) =>
                index !== i ? [task] : done === null ? [] : [{ ...task, done }],
              ),
            })
          }
        />
        <TaskList
          title={gt`Checklist`}
          addLabel={gt`Add item`}
          items={checklist.map((item) => ({ ...item, title: item.text }))}
          limit={100}
          editable={editable && !saving}
          onAdd={(text) => setDraft({ ...draft, checklist: [...checklist, { text, done: false }] })}
          onChange={(index, done) =>
            setDraft({
              ...draft,
              checklist: checklist.flatMap((task, i) =>
                index !== i ? [task] : done === null ? [] : [{ ...task, done }],
              ),
            })
          }
        />
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 font-semibold">
            <PaperclipIcon className="size-4" />
            <T>Attachments</T>
            <span className="text-xs text-muted-foreground">{files.length}</span>
          </h3>
          <div className="grid justify-items-center gap-2 rounded-xl border border-dashed bg-muted/30 p-5">
            {[...new Set(files)].map((file) => (
              <span key={file} className="text-sm wrap-anywhere">
                {file}
              </span>
            ))}
            <Button size="sm" variant="outline" onClick={openSource}>
              <ExternalLinkIcon />
              <T>Manage attachments in Kanban</T>
            </Button>
          </div>
        </section>
        <section className="space-y-4">
          <div className="flex flex-wrap gap-2 border-b pb-2">
            <Button
              size="sm"
              variant={history ? "ghost-muted" : "outline"}
              aria-pressed={!history}
              onClick={() => setHistory(false)}
            >
              <MessageSquareIcon />
              <T>Comments</T>
              <span className="rounded-full bg-muted px-1.5 text-xs">{detail.commentCount}</span>
            </Button>
            <Button
              size="sm"
              variant={history ? "outline" : "ghost-muted"}
              aria-pressed={history}
              onClick={() => setHistory(true)}
            >
              <HistoryIcon />
              <T>Activity</T>
              <span className="rounded-full bg-muted px-1.5 text-xs">{activity.length + 1}</span>
            </Button>
          </div>
          {history ? (
            <div className="grid gap-4 text-sm">
              {activity.map((event) => (
                <p
                  key={event.at + ":" + event.actor + ":" + event.detail}
                  className="wrap-anywhere"
                >
                  <strong>{event.actor}</strong> {event.detail} ·{" "}
                  <RelativeTime timestamp={event.at} />
                </p>
              ))}
              <p>
                {by} · {date}
              </p>
            </div>
          ) : (
            <>
              {composer}
              {!comments.length ? (
                <p className="text-sm text-muted-foreground">
                  <T>No comments yet.</T>
                </p>
              ) : null}
              {comments.map((comment) => (
                <article key={comment.id} className="space-y-2 border-b pb-4">
                  <div className={fieldClass}>
                    <PullRequestActorLabel actor={comment.author} />
                    <RelativeTime timestamp={comment.createdAt} />
                  </div>
                  {renderMarkdown(comment.body)}
                </article>
              ))}
              {older}
            </>
          )}
        </section>
      </div>
      <aside className="flex min-w-0 flex-col gap-4 self-start rounded-xl border bg-card p-5 text-sm text-card-foreground">
        <div className="grid gap-2">
          <div className={fieldClass}>
            <LayersIcon className="size-4" />
            <T>Stage</T>
          </div>
          {stateControl}
        </div>
        <label className="grid gap-2">
          <span className={fieldClass}>
            <CalendarIcon className="size-4" />
            <T>Due date</T>
          </span>
          <Input
            nativeInput
            type="date"
            disabled={!editable || saving}
            value={merged.due ?? ""}
            onChange={(e) => setDraft({ ...draft, due: e.target.value || null })}
          />
        </label>
        <label className="grid gap-2">
          <span className={fieldClass}>
            <TagIcon className="size-4" />
            <T>Priority</T>
          </span>
          <select
            className={selectClass}
            value={merged.priority ?? "normal"}
            disabled={!editable || saving}
            onChange={(e) =>
              setDraft({ ...draft, priority: e.target.value as KanbanCardFields["priority"] })
            }
          >
            {Object.entries(priorities).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-2">
          <span className={fieldClass}>
            <TagIcon className="size-4" />
            <T>Category</T>
          </span>
          <select
            className={selectClass}
            value={merged.label ?? ""}
            disabled={!editable || saving}
            onChange={(e) =>
              setDraft({ ...draft, label: (e.target.value || null) as KanbanCardFields["label"] })
            }
          >
            <option value="">{gt`None`}</option>
            {["Frontend", "Backend", "Design", "Bug", "Infra", "Produto"].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <div className="grid gap-2">
          <div className={fieldClass}>
            <T>Labels</T>
          </div>
          <div className="flex flex-wrap gap-1">
            {labels.map((label) => (
              <span
                key={label}
                className="flex items-center gap-1 rounded-lg bg-muted px-2 text-xs wrap-anywhere"
              >
                {label}
                {canLabel ? (
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={saving}
                    aria-label={gt`Remove ${{ item: label }}`}
                    onClick={() => setTags(labels.filter((item) => item !== label))}
                  >
                    <XIcon />
                  </Button>
                ) : null}
              </span>
            ))}
          </div>
          {canLabel ? (
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                addTag();
              }}
            >
              <Input
                value={tag}
                aria-label={gt`Add label`}
                placeholder={gt`Add label`}
                maxLength={32}
                disabled={saving || labels.length >= 12}
                onChange={(e) => setTag(e.target.value)}
              />
              <Button
                variant="outline"
                size="icon"
                type="submit"
                aria-label={gt`Add label`}
                disabled={!canAdd || saving}
              >
                <PlusIcon />
              </Button>
            </form>
          ) : null}
        </div>
        <div className="grid gap-2">
          <div className={fieldClass}>
            <UsersIcon className="size-4" />
            <T>Assignees</T>
            {assignees}
          </div>
          {detail.assignees.map((person) => (
            <PullRequestActorLabel key={person.login} actor={person} />
          ))}
        </div>
        {editable || canLabel ? (
          <Button
            disabled={!dirty || saving || (draft.title !== undefined && !draft.title.trim())}
            onClick={() => void save()}
          >
            <CheckIcon />
            <T>Save changes</T>
          </Button>
        ) : null}
        {dirty || editing ? (
          <Button disabled={saving} variant="ghost-muted" onClick={reset}>
            <T>Cancel</T>
          </Button>
        ) : null}
        <Button variant="outline" onClick={openSource}>
          <ExternalLinkIcon />
          <T>Open in Kanban</T>
        </Button>
      </aside>
    </div>
  );
}
