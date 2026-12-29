import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  eligibleMindIds,
  mindConflict,
  mindInbox,
  mindProfileChange,
  mindSections,
} from "@t3tools/client-runtime/mindBrain";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthFilesystemReadScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { MindActivity, MindItem, MindSnapshot, MindWrite } from "@t3tools/contracts/mindBrain";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { msg } from "gt-i18n";
import { useRef, useState, type ReactNode } from "react";
import { Text, TextInput, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { filesystemEnvironment } from "../../state/filesystem.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { confirmAlert } from "../../ui/uikit.ts";
import { ActionRow, Note, ToggleRow } from "./controls.tsx";

const topics = {
  Arquitetura: msg("Architecture"),
  Interface: msg("Interface"),
  Negócio: msg("Business rules"),
  Segurança: msg("Security"),
  Reaproveitamento: msg("Reuse"),
  Testes: msg("Tests"),
  Documentação: msg("Documentation"),
  Geral: msg("General"),
  Fluxograma: msg("Flowchart"),
} as const;

const kinds = {
  decision: msg("Decision"),
  inference: msg("Inference"),
  fact: msg("Fact"),
} as const;

type MindChange = MindWrite["change"];
type SaveMind = (change: MindChange) => Promise<boolean>;
type MindTab = "review" | "knowledge" | "activity" | "preferences";

export function ProjectMindBrainSection({
  member,
  checkoutLabel,
}: {
  readonly member: EnvironmentProject;
  readonly checkoutLabel: string;
}) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const canReadFiles = useEnvironmentScope(member.environmentId, AuthFilesystemReadScope);
  const canReadThreads = useEnvironmentScope(member.environmentId, AuthOrchestrationReadScope);
  if (!canReadFiles || !canReadThreads) return null;
  return (
    <GroupedSection separated>
      <ActionRow
        icon="brain"
        title={open ? m(msg("Close Mind Brain")) : m(msg("Mind Brain"))}
        line={checkoutLabel}
        onPress={() => setOpen(!open)}
      />
      {open ? <MindBrain member={member} /> : null}
    </GroupedSection>
  );
}

function MindBrain({ member }: { readonly member: EnvironmentProject }) {
  const m = useMessages();
  const { environmentId, id: projectId } = member;
  const canWrite = useAtomValue(filesystemEnvironment.mindWrite.permissionAtom(environmentId));
  const query = filesystemEnvironment.mindRead({ environmentId, input: { projectId } });
  const result = useAtomValue(query);
  const refresh = useAtomRefresh(query);
  const [tab, setTab] = useState<MindTab>("review");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const data = AsyncResult.getOrElse(result, () => null);
  const failure = result._tag === "Failure" ? Cause.squash(result.cause) : null;
  const queryError =
    result._tag === "Failure"
      ? (errorDisplayMessage(failure, m) ??
        (failure instanceof Error ? failure.message : m(msg("Could not load Mind Brain."))))
      : null;
  const disabled = !canWrite || busy || result.waiting || queryError !== null;
  const save: SaveMind = async (change) => {
    if (!data || disabled || saving.current) return false;
    saving.current = true;
    setBusy(true);
    setError(null);
    const report = (failure: unknown) =>
      setError(errorDisplayMessage(failure, m) ?? m(msg("Could not update Mind Brain.")));
    let ok = false;
    try {
      const result = await runAtomCommand(
        appAtomRegistry,
        filesystemEnvironment.mindWrite,
        { environmentId, input: { projectId, revision: data.revision, change } },
        { reportFailure: false },
      );
      if (result._tag === "Failure") report(squashAtomCommandFailure(result));
      else ok = true;
    } catch (error) {
      report(error);
    }
    saving.current = false;
    refresh();
    setBusy(false);
    return ok;
  };
  return (
    <>
      <ActionRow
        icon="arrow.clockwise"
        title={m(msg("Refresh"))}
        busy={result.waiting || busy}
        spinner
        onPress={() => {
          setError(null);
          refresh();
        }}
      />
      {queryError || error ? <Note tone="danger">{queryError ?? error ?? ""}</Note> : null}
      {data ? (
        <>
          <ToggleRow
            title={m(msg("Use project memory"))}
            description={m(msg("Include approved knowledge in project chats."))}
            value={data.profile.enabled}
            disabled={disabled}
            onChange={(enabled) => void save(mindProfileChange(data, enabled))}
          />
          <ToggleRow
            title={m(msg("Learn from chats"))}
            description={m(msg("Collect suggestions for your review after completed runs."))}
            value={data.learning ?? true}
            disabled={disabled}
            onChange={(enabled) => void save({ type: "learning", enabled })}
          />
          {!canWrite ? (
            <MindCard lines={[m(msg("This connection has read-only access to Mind Brain."))]} />
          ) : null}
          <View layout={{ paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 8 }}>
            <SegmentedControl<MindTab>
              options={[
                { value: "review", label: m(msg("Review")) },
                { value: "knowledge", label: m(msg("Knowledge")) },
                { value: "activity", label: m(msg("Activity")) },
                { value: "preferences", label: m(msg("Preferences")) },
              ]}
              selected={tab}
              onSelect={setTab}
            />
          </View>
          {tab === "review" ? <Review data={data} save={save} disabled={disabled} /> : null}
          {tab === "knowledge" ? <Knowledge data={data} save={save} disabled={disabled} /> : null}
          {tab === "activity" ? <Activity data={data} save={save} disabled={disabled} /> : null}
          {tab === "preferences" ? (
            <Preferences data={data} save={save} disabled={disabled} />
          ) : null}
        </>
      ) : null}
    </>
  );
}

function MindCard({
  title,
  lines,
  children,
}: {
  readonly title?: string;
  readonly lines: readonly (string | null)[];
  readonly children?: ReactNode;
}) {
  const theme = useTheme();
  const content = lines.filter(Boolean).join("\n");
  return (
    <View layout={{ gap: 8, paddingLeft: 16, paddingRight: 16, paddingTop: 12, paddingBottom: 12 }}>
      {title ? (
        <Text fontSize={16} fontWeight="semibold" color={theme.foreground} numberOfLines={0}>
          {title}
        </Text>
      ) : null}
      {content ? (
        <Text fontSize={14} color={theme.muted} numberOfLines={0}>
          {content}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

function ActionButtons({ children }: { readonly children: ReactNode }) {
  return <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
}

function OriginLines({
  origin,
}: {
  readonly origin: Pick<MindItem, "at" | "threadId" | "runId" | "worktree">;
}) {
  const m = useMessages();
  const theme = useTheme();
  const { at, threadId, runId, worktree } = origin;
  return (
    <Text fontSize={12} color={theme.secondary} numberOfLines={0}>
      {[
        [
          new Date(at).toLocaleString(),
          worktree ? m(msg("Worktree")) : m(msg("Project checkout")),
        ].join(" · "),
        m(msg`Thread ${{ threadId }}`),
        m(msg`Run ${{ runId }}`),
      ].join("\n")}
    </Text>
  );
}

function Review({
  data,
  save,
  disabled,
}: {
  readonly data: MindSnapshot;
  readonly save: SaveMind;
  readonly disabled: boolean;
}) {
  const m = useMessages();
  const { pending } = mindInbox(data);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(() => new Map());
  const eligible = eligibleMindIds(data).filter((id) => !drafts.has(id));
  const edit = (id: string, text: string | null) =>
    setDrafts((previous) => {
      const next = new Map(previous);
      if (text === null) next.delete(id);
      else next.set(id, text);
      return next;
    });
  const suggestion = data.suggestion;
  return (
    <>
      {suggestion ? (
        <MindCard
          title={m(msg("Pending diagnosis"))}
          lines={[
            suggestion.fingerprint !== data.fingerprint
              ? m(msg("Project files changed after this diagnosis."))
              : null,
            suggestion.entries?.length ? null : suggestion.note,
            ...(suggestion.entries ?? []).flatMap((entry) => [
              m(topics[entry.topic]),
              entry.text,
              entry.diagrams?.modules ?? null,
              entry.diagrams?.request ?? null,
              ...entry.sources,
            ]),
          ]}
        >
          <ActionButtons>
            <Button
              label={m(msg("Approve diagnosis"))}
              tone="primary"
              disabled={
                disabled ||
                suggestion.fingerprint !== data.fingerprint ||
                !suggestion.entries?.length
              }
              onPress={() => void save({ type: "approve" })}
            />
            <Button
              label={m(msg("Discard"))}
              disabled={disabled}
              onPress={() => void save({ type: "discard" })}
            />
          </ActionButtons>
        </MindCard>
      ) : null}
      {pending.length === 0 && !suggestion ? (
        <MindCard lines={[m(msg("No suggestions to review."))]} />
      ) : null}
      {eligible.length > 1 ? (
        <ActionRow
          icon="checkmark.circle"
          title={m(msg`Approve eligible suggestions (${{ count: eligible.length }})`)}
          disabled={disabled}
          onPress={() => void save({ type: "review", ids: eligible, action: "approve" })}
        />
      ) : null}
      {pending.map((item) => (
        <PendingItem
          key={item.id}
          item={item}
          conflict={item.conflict ? mindConflict(data, item.conflict) : undefined}
          draft={drafts.get(item.id) ?? null}
          setDraft={(text) => edit(item.id, text)}
          save={save}
          disabled={disabled}
        />
      ))}
    </>
  );
}

function PendingItem({
  item,
  conflict,
  draft,
  setDraft,
  save,
  disabled,
}: {
  readonly item: MindItem;
  readonly conflict: string | undefined;
  readonly draft: string | null;
  readonly setDraft: (text: string | null) => void;
  readonly save: SaveMind;
  readonly disabled: boolean;
}) {
  const m = useMessages();
  const approvalDisabled = disabled || item.blocked || item.stale || draft?.trim() === "";
  const review = (action: "approve" | "dismiss", keepBoth = false) =>
    void save({
      type: "review",
      ids: [item.id],
      action,
      ...(action === "approve" && draft !== null ? { text: draft.trim() } : {}),
      ...(keepBoth ? { keepBoth } : {}),
    }).then((ok) => {
      if (ok && draft !== null) setDraft(null);
    });
  return (
    <MindCard
      title={m(topics[item.topic])}
      lines={[
        m(kinds[item.kind]),
        draft === null ? item.text : null,
        ...item.sources,
        item.blocked ? m(msg("Evidence must match the project checkout before approval.")) : null,
        item.stale ? m(msg("Evidence has changed.")) : null,
        item.conflict ? m(msg("Possible conflict with approved knowledge")) : null,
        conflict ?? null,
      ]}
    >
      <OriginLines origin={item} />
      {draft !== null ? (
        <MindTextInput
          label={m(msg("Suggestion text"))}
          value={draft}
          maxLength={1200}
          disabled={disabled}
          onChange={setDraft}
        />
      ) : null}
      <ActionButtons>
        <Button
          label={item.conflict ? m(msg("Approve and replace")) : m(msg("Approve"))}
          tone="primary"
          disabled={approvalDisabled}
          onPress={() => review("approve")}
        />
        {item.conflict ? (
          <Button
            label={m(msg("Approve and keep both"))}
            disabled={approvalDisabled}
            onPress={() => review("approve", true)}
          />
        ) : null}
        {!item.blocked && !item.stale ? (
          <Button
            label={draft === null ? m(msg("Edit")) : m(msg("Cancel"))}
            disabled={disabled}
            onPress={() => setDraft(draft === null ? item.text : null)}
          />
        ) : null}
        <Button label={m(msg("Dismiss"))} disabled={disabled} onPress={() => review("dismiss")} />
      </ActionButtons>
    </MindCard>
  );
}

type SavedEntry = ReturnType<typeof mindSections>[number] | MindItem;

function Knowledge({
  data,
  save,
  disabled,
}: {
  readonly data: MindSnapshot;
  readonly save: SaveMind;
  readonly disabled: boolean;
}) {
  const m = useMessages();
  const entries = [...mindSections(data), ...mindInbox(data).saved];
  const forget = m(msg("Forget project memory"));
  return (
    <>
      {data.profile.note ? (
        <MindCard
          title={m(msg("Project note"))}
          lines={[
            data.profile.note,
            (data.noteStale ?? data.profile.fingerprint !== data.fingerprint)
              ? m(msg("Needs revalidation"))
              : null,
          ]}
        >
          {data.noteStale ? (
            <ActionButtons>
              <Button
                label={m(msg("Revalidate"))}
                disabled={disabled}
                onPress={() =>
                  void save(mindProfileChange(data, data.profile.enabled, data.profile.note))
                }
              />
            </ActionButtons>
          ) : null}
        </MindCard>
      ) : null}
      {entries.length === 0 && !data.profile.note ? (
        <MindCard lines={[m(msg("No approved knowledge yet."))]} />
      ) : null}
      {entries.map((entry) => (
        <SavedItem key={entry.id} entry={entry} save={save} disabled={disabled} />
      ))}
      <ActionRow
        icon="trash"
        title={forget}
        destructive
        disabled={disabled}
        onPress={() =>
          void confirmAlert({
            title: forget,
            message: m(
              msg("Delete the project’s memory, suggestions and history from this checkout?"),
            ),
            confirmTitle: forget,
            destructive: true,
          }).then((confirmed) => {
            if (confirmed) void save({ type: "forget" });
          })
        }
      />
    </>
  );
}

function SavedItem({
  entry,
  save,
  disabled,
}: {
  readonly entry: SavedEntry;
  readonly save: SaveMind;
  readonly disabled: boolean;
}) {
  const m = useMessages();
  const [draft, setDraft] = useState<string | null>(null);
  const obsolete = entry.status === "obsolete";
  const forget = m(msg("Forget"));
  return (
    <MindCard
      title={m(topics[entry.topic])}
      lines={[
        "kind" in entry ? m(kinds[entry.kind]) : null,
        draft === null ? entry.text : null,
        "diagrams" in entry ? (entry.diagrams?.modules ?? null) : null,
        "diagrams" in entry ? (entry.diagrams?.request ?? null) : null,
        entry.stale ? m(msg("Needs revalidation")) : null,
        obsolete ? m(msg("Obsolete")) : null,
        ...entry.sources,
      ]}
    >
      {"worktree" in entry ? <OriginLines origin={entry} /> : null}
      {draft !== null ? (
        <MindTextInput
          label={m(msg("Knowledge text"))}
          value={draft}
          maxLength={1200}
          disabled={disabled}
          onChange={setDraft}
        />
      ) : null}
      <ActionButtons>
        {draft === null ? (
          <Button label={m(msg("Edit"))} disabled={disabled} onPress={() => setDraft(entry.text)} />
        ) : (
          <>
            <Button
              label={m(msg("Save"))}
              tone="primary"
              disabled={disabled || draft.trim() === ""}
              onPress={() =>
                void save({
                  type: "knowledge",
                  id: entry.id,
                  action: "edit",
                  text: draft.trim(),
                }).then((ok) => {
                  if (ok) setDraft(null);
                })
              }
            />
            <Button label={m(msg("Cancel"))} disabled={disabled} onPress={() => setDraft(null)} />
          </>
        )}
        {entry.stale || obsolete ? (
          <Button
            label={m(msg("Revalidate"))}
            disabled={disabled}
            onPress={() => void save({ type: "knowledge", id: entry.id, action: "revalidate" })}
          />
        ) : null}
        {!obsolete ? (
          <Button
            label={m(msg("Mark obsolete"))}
            disabled={disabled}
            onPress={() => void save({ type: "knowledge", id: entry.id, action: "obsolete" })}
          />
        ) : null}
        <Button
          label={forget}
          disabled={disabled}
          onPress={() =>
            void confirmAlert({
              title: forget,
              message: m(msg("Remove this knowledge from project memory?")),
              confirmTitle: forget,
              destructive: true,
            }).then((confirmed) => {
              if (confirmed) void save({ type: "knowledge", id: entry.id, action: "forget" });
            })
          }
        />
      </ActionButtons>
    </MindCard>
  );
}

function Activity({
  data,
  save,
  disabled,
}: {
  readonly data: MindSnapshot;
  readonly save: SaveMind;
  readonly disabled: boolean;
}) {
  const m = useMessages();
  const restore = m(msg("Restore"));
  return (
    <>
      <MindCard
        title={m(msg("Recent activity"))}
        lines={data.recent?.length ? [] : [m(msg("No recent activity."))]}
      />
      {data.recent?.map((activity: MindActivity) => (
        <MindCard
          key={activity.runId}
          lines={[
            ...(activity.files.length ? [m(msg("Changed files")), ...activity.files] : []),
            ...(activity.tests.length ? [m(msg("Recorded tests")), ...activity.tests] : []),
          ]}
        >
          <OriginLines origin={activity} />
        </MindCard>
      ))}
      <MindCard
        title={m(msg("History"))}
        lines={data.history?.length ? [] : [m(msg("No saved versions."))]}
      />
      {data.history?.map((version) => (
        <MindCard
          key={version.id}
          title={new Date(version.at).toLocaleString()}
          lines={[version.summary]}
        >
          <Button
            label={restore}
            disabled={disabled}
            onPress={() =>
              void confirmAlert({
                title: restore,
                message: m(msg("Restore project memory to this version?")),
                confirmTitle: restore,
              }).then((confirmed) => {
                if (confirmed) void save({ type: "restore", id: version.id });
              })
            }
          />
        </MindCard>
      ))}
    </>
  );
}

function Preferences({
  data,
  save,
  disabled,
}: {
  readonly data: MindSnapshot;
  readonly save: SaveMind;
  readonly disabled: boolean;
}) {
  const m = useMessages();
  const [text, setText] = useState("");
  const [inputVersion, resetInput] = useState(0);
  const preferences = data.preferences ?? [];
  return (
    <>
      <MindCard
        title={m(msg("Global preferences"))}
        lines={[
          m(msg("These preferences apply across projects that use Mind Brain on this host.")),
        ]}
      >
        {preferences.length < 12 ? (
          <>
            <MindTextInput
              key={inputVersion}
              label={m(msg("New preference"))}
              value={text}
              maxLength={300}
              disabled={disabled}
              onChange={setText}
            />
            <Button
              label={m(msg("Add global preference"))}
              tone="primary"
              disabled={disabled || text.trim() === ""}
              onPress={() =>
                void save({ type: "preference", text: text.trim(), approved: true }).then((ok) => {
                  if (ok) {
                    setText("");
                    resetInput((version) => version + 1);
                  }
                })
              }
            />
          </>
        ) : (
          <Note>{m(msg("Global preference limit reached."))}</Note>
        )}
      </MindCard>
      {preferences.map((preference) => (
        <MindCard key={preference} lines={[preference]}>
          <Button
            label={m(msg("Revoke preference"))}
            disabled={disabled}
            onPress={() => void save({ type: "preference", text: preference, approved: false })}
          />
        </MindCard>
      ))}
    </>
  );
}

function MindTextInput({
  label,
  value,
  maxLength,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly maxLength: number;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}) {
  const theme = useTheme();
  const [initialValue] = useState(value);
  return (
    <TextInput
      placeholder={label}
      defaultValue={initialValue}
      onBeforeTextChange={(edit) =>
        disabled || edit.proposedText.length > maxLength ? edit.text : edit.proposedText
      }
      onTextChanged={(event) => onChange(event.text)}
      layout={{ minHeight: 80, paddingLeft: 12, paddingRight: 12 }}
      style={{ opacity: disabled ? 0.5 : 1, background: theme.card, cornerRadius: 12 }}
      multiline
    />
  );
}
