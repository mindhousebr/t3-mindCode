import { useAtomValue } from "@effect/atom-react";
import {
  createSharedSkillLibrary,
  sharedSkillDraft,
  skillCopy,
  type SkillDraft,
} from "@t3tools/client-runtime/sharedSkills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { TextInput } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { projectEnvironment } from "../../state/projects.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentSession, serverEnvironment } from "../../state/server.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ActionRow, ToggleRow } from "./controls.tsx";

const library = createSharedSkillLibrary({
  registry: appAtomRegistry,
  presentations: environmentPresentations.presentationsAtom,
  sessions: environmentSession,
  server: serverEnvironment,
  projects: projectEnvironment,
});

export function SharedSkillsSection({ ids }: { ids: readonly EnvironmentId[] }) {
  const hosts = useAtomValue(library.hostsAtom);
  const [draft, change] = useState<SkillDraft | null>(null);
  const m = useMessages();
  const theme = useTheme();
  const editor = draft && library.editor(hosts, draft, change, m);
  return (
    <GroupedSection
      title={m(skillCopy.title)}
      footer={m(skillCopy.description)}
      problem={editor?.notice || undefined}
      separated
    >
      {draft && editor ? (
        <>
          <TextInput
            key={`${draft.editing ? "edit" : "add"}-${draft.busy ? "busy" : "ready"}-name`}
            placeholder={m(skillCopy.name)}
            defaultValue={draft.name}
            onBeforeTextChange={(edit) =>
              draft.busy || draft.editing ? edit.text : edit.proposedText
            }
            onTextChanged={(event) => editor.patch({ name: event.text })}
            layout={{ minHeight: 46, paddingLeft: 16, paddingRight: 16 }}
            style={{ background: theme.card }}
          />
          {editor.choices.map((item) => (
            <ActionRow
              key={item.path}
              icon="plus"
              title={item.label}
              disabled={!!draft.busy}
              onPress={() => void editor.load(item)}
            />
          ))}
          <TextInput
            key={`${draft.editing ? "edit" : "add"}-${draft.busy ? "busy" : "ready"}-instructions`}
            placeholder={m(skillCopy.instructions)}
            defaultValue={draft.instructions}
            onBeforeTextChange={(edit) => (draft.busy ? edit.text : edit.proposedText)}
            onTextChanged={(event) => editor.patch({ instructions: event.text })}
            layout={{ minHeight: 120, paddingLeft: 16, paddingRight: 16 }}
            style={{ background: theme.card }}
            multiline
          />
          <ToggleRow
            title={m(skillCopy.always)}
            value={draft.always}
            disabled={!!draft.busy}
            onChange={(always) => editor.patch({ always })}
          />
          <ToggleRow
            title={m(skillCopy.global)}
            description={editor.targets}
            value={draft.everywhere}
            disabled={!!draft.busy}
            onChange={(everywhere) => editor.patch({ everywhere })}
          />
          <ActionRow
            icon="checkmark"
            title={m(skillCopy.save)}
            disabled={!editor.canSave}
            onPress={() => void editor.save()}
          />
          <ActionRow
            icon="xmark"
            title={m(skillCopy.cancel)}
            disabled={!!draft.busy}
            onPress={() => change(null)}
          />
          {draft.editing && (
            <ActionRow
              icon="trash"
              destructive
              title={m(draft.removing ? skillCopy.confirm : skillCopy.remove)}
              disabled={editor.blocked || !!draft.busy}
              onPress={() =>
                draft.removing ? void editor.save(true) : editor.patch({ removing: true })
              }
            />
          )}
        </>
      ) : (
        hosts.flatMap((host) =>
          !ids.includes(host.environmentId)
            ? []
            : [
                ...Object.entries(host.config.settings.sharedSkills).map(([name, skill]) => (
                  <ActionRow
                    key={`${host.environmentId}:${name}`}
                    icon="pencil"
                    title={`$mind:${name}`}
                    line={`${host.label} · ${m(skill.always ? skillCopy.always : skillCopy.manual)}`}
                    disabled={!host.editable}
                    onPress={() => change(sharedSkillDraft(host.environmentId, name, skill))}
                  />
                )),
                <ActionRow
                  key={host.environmentId}
                  icon="plus"
                  title={m(skillCopy.add)}
                  line={host.label}
                  disabled={!host.editable}
                  onPress={() => change(library.begin(host))}
                />,
              ],
        )
      )}
    </GroupedSection>
  );
}
