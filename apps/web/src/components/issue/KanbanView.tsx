import {
  issueMoreFailureForHost,
  kanbanBoards,
  kanbanDestination,
  MIND_KANBAN_NAME,
  type EnvironmentIssueEntry,
  type groupIssues,
  type HeldIssuePage,
} from "@t3tools/client-runtime/issue-list";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { kanbanCardPresentation } from "@t3tools/client-runtime/issue-presentation";
import { T, useGT, useMessages } from "gt-react";
import {
  PlusIcon,
  CalendarDaysIcon,
  ChevronDownIcon,
  CircleDotIcon,
  CircleDashedIcon,
  CircleEllipsisIcon,
  CircleCheckIcon,
  ClipboardCheckIcon,
  ExternalLinkIcon,
  MessageCircleIcon,
  SettingsIcon,
  UserIcon,
} from "lucide-react";

import { useAtomValue } from "@effect/atom-react";
import {
  workflowIssueActivity,
  workflowIssueKey,
  workflowIssueLink,
  type WorkflowRunTone,
} from "@t3tools/client-runtime/workflows";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useState, type DragEvent } from "react";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { toastManager } from "../ui/toast";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { issuePanelReference } from "./useIssueIntentPrefetch";
import { KanbanCreateCard } from "./KanbanCreateCard";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { KanbanIcon } from "../Icons";
import { PullRequestSearchInput } from "../pullRequest/PullRequestListFilters";
import { PullRequestActorAvatar } from "../pullRequest/pullRequestPresentation";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { RefreshIcon } from "../ui/refresh-icon";
import { Spinner } from "../ui/spinner";
import { Toggle } from "../ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import type { IssueRowTarget } from "./IssueRow";

const stageIcons: Record<string, typeof CircleDotIcon> = {
  todo: CircleDashedIcon,
  doing: CircleDotIcon,
  review: ClipboardCheckIcon,
  done: CircleCheckIcon,
  other: CircleEllipsisIcon,
};

const activityTone: Record<WorkflowRunTone, string> = {
  input: "bg-warning/15 text-warning-foreground",
  failed: "bg-destructive/10 text-destructive",
  working: "bg-info/10 text-info-foreground",
  quiet: "bg-muted text-muted-foreground",
  done: "bg-muted text-muted-foreground",
};

/** What a workflow is doing with this card now. Reads the live runs itself, so only it redraws. */
function KanbanCardActivity({ entry }: { entry: EnvironmentIssueEntry }) {
  const resolve = useMessages();
  const runs = useAtomValue(serverEnvironment.workflowRunsByIssueLive(entry.environmentId));
  const node = runs.get(workflowIssueKey(entry));
  if (node === undefined) return null;
  const { label, tone } = workflowIssueActivity(node, resolve);
  const url = workflowIssueLink(node);
  const className = cn(
    "relative z-10 mx-3 mb-3 inline-flex max-w-[calc(100%-1.5rem)] items-center gap-1.5 self-start rounded-full px-2 py-0.5 text-2xs font-semibold outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
    activityTone[tone],
  );
  const content = (
    <>
      {tone === "working" ? <Spinner size="xs" aria-hidden /> : null}
      <span dir="auto" className="truncate">
        {label}
      </span>
      {url === null ? null : <ExternalLinkIcon aria-hidden className="size-3 shrink-0" />}
    </>
  );
  return url === null ? (
    <Link
      to="/workflows"
      search={{ env: entry.environmentId, run: node.run.runId }}
      draggable={false}
      className={className}
    >
      {content}
    </Link>
  ) : (
    <a href={url} target="_blank" rel="noopener noreferrer" draggable={false} className={className}>
      {content}
    </a>
  );
}

interface CardActions {
  selected: EnvironmentIssueEntry | null;
  onSelect: (entry: IssueRowTarget) => void;
  onIntent: (entry: IssueRowTarget | null) => void;
}

function KanbanCard({
  entry,
  selected,
  onSelect,
  onIntent,
  date,
  marker,
  dragging,
  moving,
  onDrag,
}: CardActions & {
  entry: EnvironmentIssueEntry;
  date: Intl.DateTimeFormat;
  marker: "before" | "after" | undefined;
  dragging: boolean;
  moving: string | null;
  onDrag: (card: EnvironmentIssueEntry | null) => void;
}) {
  const gt = useGT();
  const canMove = useAtomValue(issueEnvironment.setState.permissionAtom(entry.environmentId));
  const { name, initials, hue, code, title } = kanbanCardPresentation(entry);
  const { priority, due } = entry.boardCard ?? {};
  const people = entry.assignees.map((person) => person.name ?? person.login).join(", ");
  return (
    <div
      draggable={canMove && moving === null}
      data-card-url={entry.url}
      data-marker={marker}
      data-dragging={dragging || moving === entry.url || undefined}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-mind-card", entry.key);
        onIntent(null);
        onDrag(entry);
      }}
      onDragEnd={() => onDrag(null)}
      data-current={selected === entry || undefined}
      onPointerEnter={() => onIntent(entry)}
      onPointerLeave={() => onIntent(null)}
      onFocus={() => onIntent(entry)}
      onBlur={() => onIntent(null)}
      className="flex w-full shrink-0 cursor-pointer [&[draggable=true]]:cursor-grab data-dragging:opacity-50 relative before:absolute before:inset-x-0 before:h-1 before:bg-primary before:hidden data-[marker=before]:before:block data-[marker=after]:before:block data-[marker=before]:before:top-0 data-[marker=after]:before:bottom-0 flex-col overflow-hidden rounded-xl border border-border bg-card text-left text-card-foreground outline-none [content-visibility:auto] [contain-intrinsic-block-size:153px] hover:border-primary has-[>button:focus-visible]:ring-2 has-[>button:focus-visible]:ring-inset has-[>button:focus-visible]:ring-ring data-current:border-primary"
    >
      {/* Its hit area covers the whole card; the activity's own link sits above it. */}
      <button
        type="button"
        aria-current={selected === entry || undefined}
        onClick={() => onSelect(entry)}
        className="w-full cursor-[inherit] text-start outline-none after:absolute after:inset-0"
      >
        <span className="flex w-full items-center gap-2.5 px-3 pt-3">
          <span
            aria-hidden
            className="grid size-8 shrink-0 place-items-center rounded-lg text-2xs font-bold"
            style={{
              backgroundColor: `light-dark(oklch(90% 0.05 ${hue}), oklch(38% 0.055 ${hue}))`,
              color: `light-dark(oklch(36% 0.08 ${hue}), oklch(92% 0.04 ${hue}))`,
            }}
          >
            {initials}
          </span>
          <span className="min-w-0 flex-1 leading-snug">
            <strong dir="auto" className="block truncate text-sm font-semibold">
              {name}
            </strong>
            <span className="block truncate text-2xs text-muted-foreground">
              {code} · <bdi>{entry.state.name}</bdi>
            </span>
          </span>
          {priority === "urgent" || priority === "high" ? (
            <span
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-2xs font-semibold",
                priority === "urgent"
                  ? "bg-destructive/10 text-destructive"
                  : "bg-warning/15 text-warning-foreground",
              )}
            >
              {priority === "urgent" ? gt`Urgent` : gt`High priority`}
            </span>
          ) : null}
        </span>
        <span
          dir={textDirection(title)}
          className="mt-2.5 mb-3 line-clamp-2 h-10 w-full px-3 text-start text-sm leading-5 font-semibold tracking-tight wrap-anywhere"
        >
          {title}
        </span>
      </button>
      <KanbanCardActivity entry={entry} />
      <span className="flex h-10.5 w-full items-center gap-2 border-t border-border pr-3 pl-3.5 text-xs font-medium text-muted-foreground">
        <MessageCircleIcon aria-hidden className="size-4" />
        <span className="tabular-nums">{entry.commentCount}</span>
        <span className="flex-1" />
        {due && Number.isFinite(Date.parse(due)) ? (
          <time dateTime={due} className="inline-flex items-center gap-1">
            <CalendarDaysIcon aria-hidden className="size-3.5" />
            {date.format(Date.parse(due))}
          </time>
        ) : null}
        {people ? (
          <span className="flex items-center -space-x-1">
            <span className="sr-only">{people}</span>
            {entry.assignees.slice(0, 3).map((actor) => (
              <PullRequestActorAvatar
                actor={actor}
                key={actor.login}
                className="size-5 ring-1 ring-card"
              />
            ))}
            {entry.assignees.length > 3 ? <span>+{entry.assignees.length - 3}</span> : null}
          </span>
        ) : null}
      </span>
    </div>
  );
}

export function KanbanView(
  props: CardActions & {
    held: ReadonlyMap<EnvironmentId, HeldIssuePage>;
    group: ReturnType<typeof groupIssues>[number] | undefined;
    board: string | undefined;
    onBoard: (id: string) => void;
    mine: boolean;
    onMine: (mine: boolean) => void;
    query: string;
    onQuery: (query: string) => void;
    busy: boolean;
    onRefresh: () => void;
    error: string | null;
    loadingMore: string | null;
    onLoadMore: (environmentId: EnvironmentId, host: string) => void;
  },
) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const { group, busy, query, onQuery, onRefresh } = props;
  const resolve = useMessages();
  const [creating, setCreating] = useState<{ column?: string } | null>(null);
  const [drag, setDrag] = useState<EnvironmentIssueEntry | null>(null);
  const [hover, setHover] = useState<{
    column: string;
    url: string | undefined;
    after: boolean;
  } | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const move = useAtomCommand(issueEnvironment.setState, { reportFailure: false });
  const legacyCard = drag ?? group?.rows.find((row) => row.scope === props.board);
  const legacy = useEnvironmentQuery(
    legacyCard && !legacyCard.boardCard
      ? issueEnvironment.detail({
          environmentId: legacyCard.environmentId,
          input: issuePanelReference(legacyCard),
        })
      : null,
  );
  const {
    choices: boards,
    current,
    projects,
    canFilterMine,
  } = kanbanBoards(props.held, group?.rows ?? [], props.board, resolve, legacy.data, props.mine);
  const project = projects.find((p) => p.scope === current.scope);
  const initial = project ?? projects[0];
  const onDrag = (card: EnvironmentIssueEntry | null) => {
    setDrag(card);
    setHover(null);
  };
  const placement = (event: DragEvent<HTMLElement>, column: string) => {
    let element = (event.target as HTMLElement).closest<HTMLElement>("[data-card-url]");
    if (!element) {
      // A drop can land in the gutter between two cards or on the column heading.
      const cards = event.currentTarget.querySelectorAll<HTMLElement>("[data-card-url]");
      let lo = 0,
        hi = cards.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cards[mid]!.getBoundingClientRect().bottom < event.clientY) lo = mid + 1;
        else hi = mid;
      }
      element = cards[Math.min(lo, cards.length - 1)] ?? null;
    }
    const rect = element?.getBoundingClientRect();
    return {
      column,
      url: element?.dataset.cardUrl,
      after: !!rect && event.clientY >= rect.top + rect.height / 2,
    };
  };
  const drop = async (event: DragEvent<HTMLElement>, column: string) => {
    if (!drag || moving) return;
    event.preventDefault();
    onDrag(null);
    const origin = projects.find((p) => p.scope === drag.scope);
    if (!origin) return;
    const { url, after } = placement(event, column);
    const anchor = group?.rows.find((row) => row.url === url);
    const destination = kanbanDestination(origin, drag, column, !project, anchor, after);
    if (!destination) {
      if (
        !origin.ordered &&
        anchor &&
        anchor.scope === drag.scope &&
        drag.state.name === anchor.state.name &&
        anchor.url !== drag.url
      ) {
        toastManager.add({
          type: "info",
          title: gt`Update the Mind Code server to reorder cards within a column.`,
        });
        return;
      }
      if (
        !project &&
        !origin.columns.some((c) => c.stage === column && c.name === drag.state.name)
      ) {
        toastManager.add({ type: "error", title: gt`Choose a destination in the project board.` });
      }
      return;
    }
    const { environmentId } = drag;
    setMoving(drag.url);
    const result = await move({
      environmentId,
      input: { ...issuePanelReference(drag), ...destination },
    });
    setMoving(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`The state could not be changed`,
        description: readableFailure(squashAtomCommandFailure(result), gt`The tracker refused it.`),
      });
    }
    refreshIssueLists(environmentId);
  };
  const errors = [
    ...(props.error ? [props.error] : []),
    ...(group && !group.tracker.configured && group.tracker.detail ? [group.tracker.detail] : []),
    ...(group?.errors.map((error) => `${error.projectTitle}: ${error.message}`) ?? []),
  ];
  const needsSetup = !busy && !query && errors.length === 0 && !group;
  const settings = <Link to="/settings/source-control" hash="issue-trackers" />;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pt-2 pb-4 @3xl/issue-list:px-6">
      {creating && initial ? (
        <KanbanCreateCard
          projects={projects}
          initial={initial}
          initialColumn={creating.column}
          onClose={() => setCreating(null)}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {group ? (
          <Menu>
            <MenuTrigger render={<Button variant="ghost" />}>
              <KanbanIcon aria-hidden className="size-4" />
              <span dir="auto" className="max-w-52 truncate">
                {current.name}
              </span>
              <ChevronDownIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuRadioGroup value={current.scope} onValueChange={props.onBoard}>
                {boards.map((board) => (
                  <MenuRadioItem closeOnClick key={board.scope} value={board.scope}>
                    <span dir="auto" className="max-w-72 truncate">
                      {board.name}
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuPopup>
          </Menu>
        ) : null}
        {group ? (
          // A disabled toggle takes no pointer events, so its wrapper carries the reason.
          <Tooltip disabled={canFilterMine}>
            <TooltipTrigger render={<span />}>
              <Toggle
                variant="outline"
                pressed={props.mine && canFilterMine}
                onPressedChange={props.onMine}
                disabled={!canFilterMine}
              >
                <UserIcon aria-hidden />
                <T>Mind Code cards</T>
              </Toggle>
            </TooltipTrigger>
            <TooltipPopup>
              <T>
                To filter these cards, update the Mind Code server and link its Kanban token to a
                user.
              </T>
            </TooltipPopup>
          </Tooltip>
        ) : null}
        <div className="ml-auto flex min-w-0 flex-1 basis-56 items-center justify-end gap-2">
          {group || query ? (
            <div className="min-w-0 max-w-72 flex-1">
              <PullRequestSearchInput
                value={query}
                busy={busy}
                label={gt`Search cards`}
                placeholder={gt`Search cards`}
                onChange={onQuery}
                onSubmit={onQuery}
              />
            </div>
          ) : null}
          {initial && group?.tracker.capabilities?.create ? (
            <Button onClick={() => setCreating({})}>
              <PlusIcon aria-hidden />
              <T>New card</T>
            </Button>
          ) : null}
          <Button
            variant="ghost-muted"
            size="icon"
            aria-label={gt`Refresh`}
            onClick={onRefresh}
            disabled={busy}
          >
            <RefreshIcon refreshing={busy} />
          </Button>
          {!needsSetup ? (
            <Button
              variant="ghost-muted"
              size="icon"
              aria-label={gt`Issue trackers`}
              render={settings}
            >
              <SettingsIcon aria-hidden />
            </Button>
          ) : null}
        </div>
      </div>
      {errors.length > 0 ? (
        <div
          role="alert"
          className="flex max-h-32 items-center gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs"
        >
          <div className="max-h-24 min-w-0 flex-1 overflow-y-auto wrap-anywhere">
            {[...new Set(errors)].map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
          <Button size="xs" variant="outline" disabled={busy} onClick={onRefresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
      {group ? (
        <div
          key={current.scope}
          className="flex min-h-0 flex-1 snap-x items-start gap-3.5 overflow-auto overscroll-contain pb-3"
        >
          {!current.columns.length && !errors.length ? (
            <div className="grid flex-1 place-items-center rounded-xl border border-dashed p-8 text-sm text-muted-foreground">
              {busy ? <Spinner /> : query ? gt`No results` : gt`No cards`}
            </div>
          ) : null}
          {current.columns.map((column) => {
            const Icon = stageIcons[column.stage] ?? CircleEllipsisIcon;
            return (
              <section
                key={column.id}
                data-over={hover?.column === column.id || undefined}
                onDragOver={(event) => {
                  if (!drag) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  const next = placement(event, column.id);
                  if (
                    next.column !== hover?.column ||
                    next.url !== hover.url ||
                    next.after !== hover.after
                  )
                    setHover(next);
                }}
                onDrop={(event) => void drop(event, column.id)}
                className="flex data-over:border-primary max-h-full min-w-[82cqw] @xl/issue-list:min-w-64 flex-1 snap-start flex-col gap-2.5 rounded-xl border border-border bg-muted/40 p-2.5"
              >
                <h2 className="flex min-h-8.5 items-center gap-2 px-1 text-sm font-semibold tracking-tight">
                  <Icon
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0",
                      column.stage === "doing"
                        ? "text-primary"
                        : column.stage === "review"
                          ? "text-warning-foreground"
                          : "text-muted-foreground",
                    )}
                  />
                  <span dir="auto" className="truncate">
                    {column.name}
                  </span>
                  <span className="ml-auto rounded-md border border-border bg-card px-1.5 py-0.5 text-2xs text-muted-foreground tabular-nums">
                    {column.count}
                  </span>
                  {project?.ordered && group.tracker.capabilities?.create ? (
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`New card in ${{ stage: column.name }}`}
                      onClick={() => setCreating({ column: column.id })}
                    >
                      <PlusIcon aria-hidden />
                    </Button>
                  ) : null}
                </h2>
                <div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto overscroll-y-contain">
                  {column.cards.map((entry) => (
                    <KanbanCard
                      key={entry.url}
                      entry={entry}
                      dragging={drag?.url === entry.url}
                      moving={moving}
                      marker={
                        hover?.url === entry.url && entry.boardCard && drag?.scope === entry.scope
                          ? hover.after
                            ? "after"
                            : "before"
                          : undefined
                      }
                      onDrag={onDrag}
                      date={date}
                      selected={props.selected}
                      onSelect={props.onSelect}
                      onIntent={props.onIntent}
                    />
                  ))}
                  {column.count === 0 ? (
                    <div className="rounded-lg border border-dashed border-border py-5 text-center text-xs text-muted-foreground">
                      {query ? gt`No results` : gt`No cards`}
                    </div>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      ) : busy ? (
        <div className="grid flex-1 place-items-center">
          <Spinner />
        </div>
      ) : (
        <Empty>
          <div aria-hidden className="flex gap-1.5 rounded-xl border bg-muted/40 p-2.5 shadow-xs">
            {["todo", "doing", "done"].map((stage, index) => (
              <div key={stage} className="flex w-12 flex-col gap-1.5">
                <span
                  className={cn(
                    "h-1 w-5 rounded-full",
                    stage === "doing" ? "bg-(--kb-accent)" : "bg-muted-foreground/60",
                  )}
                />
                <span className="h-6 rounded border bg-card" />
                {index !== 1 ? <span className="h-4 rounded border bg-card" /> : null}
              </div>
            ))}
          </div>
          <EmptyHeader>
            <EmptyTitle>
              {needsSetup
                ? MIND_KANBAN_NAME
                : errors.length
                  ? gt`Could not load issues`
                  : query
                    ? gt`No results`
                    : gt`No cards`}
            </EmptyTitle>
            {needsSetup ? (
              <EmptyDescription>
                <T>Link a project in Settings to see its cards here.</T>
              </EmptyDescription>
            ) : null}
          </EmptyHeader>
          {needsSetup ? (
            <Button render={settings}>
              <SettingsIcon aria-hidden />
              <T>Open settings</T>
            </Button>
          ) : null}
        </Empty>
      )}
      {group?.more.map((id) => {
        const page = props.held.get(id);
        const failure = page ? issueMoreFailureForHost(page, group.tracker.host) : null;
        return (
          <div key={id} className="flex items-center justify-center gap-2">
            {failure ? <span className="text-xs text-destructive">{failure}</span> : null}
            <Button
              size="sm"
              variant="outline"
              disabled={props.loadingMore !== null || !!page?.rereading}
              onClick={() => props.onLoadMore(id, group.tracker.host)}
            >
              {props.loadingMore ? gt`Loading…` : failure ? gt`Retry` : gt`Load more`}
            </Button>
          </div>
        );
      })}
    </div>
  );
}
