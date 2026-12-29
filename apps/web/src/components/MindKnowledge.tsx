import {
  eligibleMindIds,
  mindConflict,
  mindInbox,
  mindSections,
} from "@t3tools/client-runtime/mindBrain";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MindEntry, MindItem, MindSnapshot, MindWrite } from "@t3tools/contracts/mindBrain";
import { Link } from "@tanstack/react-router";
import { msg, Plural, T, useGT, useMessages, Var } from "gt-react";
import {
  ActivityIcon,
  ArchiveIcon,
  BookOpenCheckIcon,
  ChevronRightIcon,
  HistoryIcon,
  InboxIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { requestConfirmDialog } from "../confirmDialog";
import { useClientSettings } from "../hooks/useSettings";
import { useQuietThreadShell } from "../state/entities";
import { textDirection } from "../textDirection";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatDateTimeTimestamp } from "../timestampFormat";
import { MindFlowcharts } from "./MindFlowcharts";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Switch } from "./ui/switch";
import { Textarea } from "./ui/textarea";

export type SaveMind = (change: MindWrite["change"]) => Promise<boolean>;
interface MindPanelProps {
  readonly data: MindSnapshot;
  readonly disabled: boolean;
  readonly save: SaveMind;
}

function MindTime({ at }: { readonly at: string }) {
  const format = useClientSettings((settings) => settings.timestampFormat);
  return <time dateTime={at}>{formatDateTimeTimestamp(at, format)}</time>;
}

function RunOrigin({
  environmentId,
  threadId,
  runId,
  at,
  worktree,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly runId: string;
  readonly at: string;
  readonly worktree: boolean;
}) {
  const ref = scopeThreadRef(environmentId, ThreadId.make(threadId));
  const shell = useQuietThreadShell(ref);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <MindTime at={at} />
      {shell && !shell.deletedAt ? (
        <Link
          className="max-w-full truncate text-foreground underline underline-offset-2"
          to="/$environmentId/$threadId"
          params={buildThreadRouteParams(ref)}
          dir="auto"
        >
          {shell.title}
        </Link>
      ) : (
        <span className="max-w-full font-mono wrap-anywhere" dir="ltr">
          {threadId}
        </span>
      )}
      <span className="max-w-full wrap-anywhere">
        <T>
          Run <Var>{runId}</Var>
        </T>
      </span>
      {worktree && (
        <Badge size="sm" variant="warning">
          <T>Worktree</T>
        </Badge>
      )}
    </div>
  );
}

function EvidenceList({
  label,
  values,
}: {
  readonly label: ReactNode;
  readonly values: readonly string[];
}) {
  if (!values.length) return null;
  return (
    <div className="space-y-1">
      <div className="text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
        {label}
      </div>
      <ul className="space-y-1 font-mono text-xs wrap-anywhere" dir="ltr">
        {[...new Set(values)].map((value) => (
          <li key={value}>{value}</li>
        ))}
      </ul>
    </div>
  );
}

function KindBadge({ kind }: { readonly kind: MindItem["kind"] }) {
  return (
    <Badge size="sm" variant="secondary">
      {kind === "decision" ? (
        <T>Decision</T>
      ) : kind === "inference" ? (
        <T>Inference</T>
      ) : (
        <T>Fact</T>
      )}
    </Badge>
  );
}

const topicLabels = {
  Arquitetura: msg("Architecture"),
  Fluxograma: msg("Flowcharts"),
  Interface: msg("Interface"),
  Negócio: msg("Business rules"),
  Segurança: msg("Security"),
  Reaproveitamento: msg("Reuse"),
  Testes: msg("Tests"),
  Documentação: msg("Documentation"),
  Geral: msg("General"),
} satisfies Record<MindEntry["topic"], string>;

export function MindTopic({ topic }: { readonly topic: MindEntry["topic"] }) {
  const m = useMessages();
  return m(topicLabels[topic]);
}

const entrySummaryClass =
  "group flex cursor-pointer list-none items-center justify-between gap-2 p-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring/60 [&::-webkit-details-marker]:hidden";

function InboxItem({
  item,
  conflict,
  disabled,
  environmentId,
  save,
  onDraftChange,
}: {
  readonly item: MindItem;
  readonly conflict: string | undefined;
  readonly disabled: boolean;
  readonly environmentId: EnvironmentId;
  readonly save: SaveMind;
  readonly onDraftChange: (id: string, editing: boolean) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const approveDisabled =
    disabled || item.blocked || item.stale || (draft !== null && !draft.trim());
  const approve = async (keepBoth = false) => {
    if (
      item.conflict &&
      !keepBoth &&
      !(await requestConfirmDialog(
        gt`Replace the conflicting approved knowledge with this suggestion?`,
      ))
    ) {
      return;
    }
    if (
      await save({
        type: "review",
        ids: [item.id],
        action: "approve",
        ...(draft === null ? {} : { text: draft.trim() }),
        ...(keepBoth ? { keepBoth } : {}),
      })
    ) {
      onDraftChange(item.id, false);
    }
  };
  return (
    <details className="rounded-lg border border-border">
      <summary className={entrySummaryClass}>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            <MindTopic topic={item.topic} />
            <KindBadge kind={item.kind} />
            {item.conflict && (
              <Badge size="sm" variant="warning">
                <T>Conflict</T>
              </Badge>
            )}
            {(item.blocked || item.stale) && (
              <Badge size="sm" variant="warning">
                <T>Needs matching evidence</T>
              </Badge>
            )}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground" dir="auto">
            {draft ?? item.text}
          </span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" />
      </summary>
      <div className="space-y-3 border-t border-border p-3">
        {draft === null ? (
          <div className="text-sm whitespace-pre-wrap wrap-anywhere" dir={textDirection(item.text)}>
            {item.text}
          </div>
        ) : (
          <Textarea
            aria-label={gt`Edit suggestion`}
            maxLength={1200}
            rows={3}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        )}
        <RunOrigin environmentId={environmentId} {...item} />
        <EvidenceList label={<T>Source files</T>} values={item.sources} />
        {item.blocked || item.stale ? (
          <p>
            {item.worktree ? (
              <T>Match the worktree evidence to the main checkout before approval.</T>
            ) : (
              <T>Refresh after verifying the source files in the main checkout.</T>
            )}
          </p>
        ) : item.worktree ? (
          <p>
            <T>The cited worktree files match the main checkout.</T>
          </p>
        ) : null}
        {item.conflict && (
          <div className="space-y-1 rounded-md bg-warning/8 p-2.5 text-sm wrap-anywhere">
            <p>
              <T>Review the conflicting knowledge before deciding which guidance to keep.</T>
            </p>
            {conflict && <blockquote dir={textDirection(conflict)}>{conflict}</blockquote>}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="xs" disabled={approveDisabled} onClick={() => void approve()}>
            {item.conflict ? <T>Replace and approve</T> : <T>Approve</T>}
          </Button>
          {item.conflict && (
            <Button
              size="xs"
              variant="outline"
              disabled={approveDisabled}
              onClick={() => void approve(true)}
            >
              <T>Approve and keep both</T>
            </Button>
          )}
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              onDraftChange(item.id, draft === null);
              setDraft(draft === null ? item.text : null);
            }}
          >
            {draft === null ? <T>Edit before approval</T> : <T>Cancel edit</T>}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled}
            onClick={async () => {
              if (await save({ type: "review", ids: [item.id], action: "dismiss" })) {
                onDraftChange(item.id, false);
              }
            }}
          >
            <T>Dismiss</T>
          </Button>
        </div>
      </div>
    </details>
  );
}

export function MindReview({
  data,
  disabled,
  environmentId,
  save,
}: MindPanelProps & { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const [draftIds, setDraftIds] = useState<readonly string[]>([]);
  const learning = data.learning ?? true;
  const { pending } = mindInbox(data);
  const eligible = eligibleMindIds(data).filter((id) => !draftIds.includes(id));
  return (
    <section className="min-w-0 space-y-4 rounded-2xl border border-border bg-card/35 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h2>
            <InboxIcon />
            <T>Learning inbox</T>
          </h2>
          <p>
            <T>Review suggestions from completed runs before they enter project memory.</T>
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs font-medium">
          <T>Learn from runs</T>
          <Switch
            aria-label={gt`Learn from runs`}
            size="sm"
            disabled={disabled}
            checked={learning}
            onCheckedChange={(enabled) => void save({ type: "learning", enabled })}
          />
        </label>
      </div>
      {!learning && (
        <p>
          <T>Learning is paused for this project.</T>
        </p>
      )}
      {eligible.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2">
          <p>
            <T>
              <Plural
                n={eligible.length}
                one={
                  <>
                    <Var>{eligible.length}</Var> suggestion ready for batch approval
                  </>
                }
              >
                <Var>{eligible.length}</Var> suggestions ready for batch approval
              </Plural>
            </T>
          </p>
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            onClick={() => void save({ type: "review", ids: eligible, action: "approve" })}
          >
            <T>Approve eligible suggestions</T>
          </Button>
        </div>
      )}
      <div className="space-y-2">
        {pending.map((item) => (
          <InboxItem
            key={item.id}
            item={item}
            conflict={item.conflict ? mindConflict(data, item.conflict) : undefined}
            disabled={disabled}
            environmentId={environmentId}
            save={save}
            onDraftChange={(id, editing) =>
              setDraftIds((current) =>
                editing ? [...current, id] : current.filter((entry) => entry !== id),
              )
            }
          />
        ))}
        {!pending.length && (
          <p>
            <T>No suggestions to review.</T>
          </p>
        )}
      </div>
      <RecentMindActivity data={data} environmentId={environmentId} />
    </section>
  );
}

function RecentMindActivity({
  data,
  environmentId,
}: {
  readonly data: MindSnapshot;
  readonly environmentId: EnvironmentId;
}) {
  return (
    <details className="rounded-lg border border-border">
      <summary className={entrySummaryClass}>
        <span className="flex items-center gap-2 text-sm font-medium">
          <ActivityIcon className="size-4 text-muted-foreground" />
          <T>Recent project activity</T>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" />
      </summary>
      <div className="divide-y divide-border border-t border-border px-3">
        {data.recent?.map((activity) => (
          <div className="space-y-2 py-3" key={`${activity.threadId}:${activity.runId}`}>
            <RunOrigin environmentId={environmentId} {...activity} />
            <EvidenceList label={<T>Changed files</T>} values={activity.files} />
            <EvidenceList label={<T>Tests reported</T>} values={activity.tests} />
          </div>
        ))}
        {!data.recent?.length && (
          <p className="py-3">
            <T>No completed runs recorded.</T>
          </p>
        )}
      </div>
    </details>
  );
}

type SavedEntry = ReturnType<typeof mindSections>[number] | MindItem;

function ApprovedEntry({
  entry,
  diagrams,
  environmentId,
  disabled,
  save,
}: {
  readonly entry: SavedEntry;
  readonly diagrams: MindEntry["diagrams"];
  readonly environmentId: EnvironmentId;
  readonly disabled: boolean;
  readonly save: SaveMind;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const obsolete = entry.status === "obsolete";
  const sourceItem = "threadId" in entry ? entry : null;
  const edit = async () => {
    if (draft === null || !draft.trim()) return;
    if (await save({ type: "knowledge", id: entry.id, action: "edit", text: draft.trim() })) {
      setDraft(null);
    }
  };
  const forget = async () => {
    if (
      await requestConfirmDialog(gt`Forget this item from project memory?`, {
        variant: "destructive",
      })
    ) {
      await save({ type: "knowledge", id: entry.id, action: "forget" });
    }
  };
  return (
    <details className="rounded-lg border border-border">
      <summary className={entrySummaryClass}>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            <MindTopic topic={entry.topic} />
            {sourceItem && <KindBadge kind={sourceItem.kind} />}
            {obsolete ? (
              <Badge size="sm" variant="secondary">
                <T>Obsolete</T>
              </Badge>
            ) : entry.stale ? (
              <Badge size="sm" variant="warning">
                <T>Needs revalidation</T>
              </Badge>
            ) : null}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground" dir="auto">
            {entry.text}
          </span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" />
      </summary>
      <div className="space-y-3 border-t border-border p-3">
        {draft === null ? (
          <div
            dir={textDirection(entry.text)}
            className="whitespace-pre-wrap text-sm wrap-anywhere"
          >
            {entry.text}
          </div>
        ) : (
          <Textarea
            aria-label={gt`Edit approved knowledge`}
            maxLength={1200}
            rows={3}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        )}
        {diagrams && <MindFlowcharts diagrams={diagrams} />}
        {sourceItem && <RunOrigin environmentId={environmentId} {...sourceItem} />}
        <EvidenceList label={<T>Source files</T>} values={entry.sources} />
        {!obsolete && entry.stale && (
          <p>
            <T>This item is held out of context until you revalidate its sources.</T>
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {draft !== null ? (
            <>
              <Button size="xs" disabled={disabled || !draft.trim()} onClick={() => void edit()}>
                <T>Save edit</T>
              </Button>
              <Button size="xs" variant="outline" onClick={() => setDraft(null)}>
                <T>Cancel edit</T>
              </Button>
            </>
          ) : (
            <>
              {!obsolete && (
                <>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={disabled}
                    onClick={() => setDraft(entry.text)}
                  >
                    <T>Edit</T>
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={disabled}
                    onClick={() =>
                      void save({ type: "knowledge", id: entry.id, action: "obsolete" })
                    }
                  >
                    <ArchiveIcon />
                    <T>Mark obsolete</T>
                  </Button>
                </>
              )}
              <Button
                variant={obsolete || entry.stale ? "outline" : "ghost"}
                size="xs"
                disabled={disabled}
                onClick={() => void save({ type: "knowledge", id: entry.id, action: "revalidate" })}
              >
                {obsolete ? <T>Revalidate and reactivate</T> : <T>Revalidate</T>}
              </Button>
              <Button
                variant="ghost-destructive"
                size="xs"
                disabled={disabled}
                onClick={() => void forget()}
              >
                <T>Forget item</T>
              </Button>
            </>
          )}
        </div>
      </div>
    </details>
  );
}

export function MindApprovedKnowledge({
  data,
  environmentId,
  disabled,
  save,
}: MindPanelProps & { readonly environmentId: EnvironmentId }) {
  const sections = mindSections(data);
  const { saved } = mindInbox(data);
  return (
    <section className="min-w-0 space-y-3 rounded-2xl border border-border bg-card/35 p-4">
      <div>
        <h2>
          <BookOpenCheckIcon />
          <T>Project knowledge</T>
        </h2>
        <p>
          <T>Review saved knowledge when project files change.</T>
        </p>
      </div>
      <div className="space-y-2">
        {sections.map((entry) => (
          <ApprovedEntry
            key={entry.id}
            entry={entry}
            diagrams={
              data.profile.entries?.find((section) => section.topic === entry.topic)?.diagrams
            }
            environmentId={environmentId}
            disabled={disabled}
            save={save}
          />
        ))}
        {saved.map((entry) => (
          <ApprovedEntry
            key={entry.id}
            entry={entry}
            diagrams={undefined}
            environmentId={environmentId}
            disabled={disabled}
            save={save}
          />
        ))}
        {!sections.length && !saved.length && (
          <p>
            <T>No approved knowledge yet.</T>
          </p>
        )}
      </div>
      <MindVersionHistory data={data} disabled={disabled} save={save} />
    </section>
  );
}

function MindVersionHistory({ data, disabled, save }: MindPanelProps) {
  const gt = useGT();
  const restore = async (id: string) => {
    if (await requestConfirmDialog(gt`Restore project memory to this version?`)) {
      await save({ type: "restore", id });
    }
  };
  return (
    <details className="rounded-lg border border-border">
      <summary className={entrySummaryClass}>
        <span className="flex items-center gap-2 text-sm font-medium">
          <HistoryIcon className="size-4 text-muted-foreground" />
          <T>Version history</T>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" />
      </summary>
      <div className="divide-y divide-border border-t border-border px-3">
        {data.history?.map((version) => (
          <div key={version.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm wrap-anywhere" dir={textDirection(version.summary)}>
                {version.summary}
              </div>
              <div className="text-xs text-muted-foreground">
                <MindTime at={version.at} />
              </div>
            </div>
            <Button
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => void restore(version.id)}
            >
              <T>Restore version</T>
            </Button>
          </div>
        ))}
        {!data.history?.length && (
          <p className="py-3">
            <T>No saved versions yet.</T>
          </p>
        )}
      </div>
    </details>
  );
}

export function MindEnvironmentPreferences({ data, disabled, save }: MindPanelProps) {
  const gt = useGT();
  const [draft, setDraft] = useState("");
  const atLimit = (data.preferences?.length ?? 0) >= 12;
  const approve = async () => {
    const text = draft.trim();
    if (!text) return;
    if (
      await requestConfirmDialog(
        gt`Use this preference in every project with memory enabled in this environment?`,
        {
          details: (
            <p dir={textDirection(text)} className="whitespace-pre-wrap wrap-anywhere">
              {text}
            </p>
          ),
        },
      )
    ) {
      if (await save({ type: "preference", text, approved: true })) setDraft("");
    }
  };
  return (
    <section className="min-w-0 space-y-3 rounded-2xl border border-border bg-card/35 p-4">
      <div>
        <h2>
          <SlidersHorizontalIcon />
          <T>Environment preferences</T>
        </h2>
        <p>
          <T>Write a preference for every project with memory enabled in this environment.</T>
        </p>
      </div>
      <label className="block space-y-1">
        <span className="text-sm font-medium">
          <T>New preference</T>
        </span>
        <Textarea
          aria-label={gt`New environment preference`}
          maxLength={300}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <Button
        size="xs"
        variant="outline"
        disabled={disabled || atLimit || !draft.trim() || data.preferences?.includes(draft.trim())}
        onClick={() => void approve()}
      >
        <T>Approve for this environment</T>
      </Button>
      {atLimit && (
        <p>
          <T>
            Revoke a preference before approving another. This environment has reached the limit of
            12.
          </T>
        </p>
      )}
      <ul className="space-y-2">
        {data.preferences?.map((preference) => (
          <li
            key={preference}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2"
          >
            <span className="min-w-0 flex-1 text-sm wrap-anywhere" dir={textDirection(preference)}>
              {preference}
            </span>
            <Button
              size="xs"
              variant="ghost"
              disabled={disabled}
              onClick={() => void save({ type: "preference", text: preference, approved: false })}
            >
              <T>Revoke preference</T>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
