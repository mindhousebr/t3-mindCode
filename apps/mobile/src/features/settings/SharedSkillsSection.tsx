import { useAtomValue } from "@effect/atom-react";
import {
  createSharedSkillLibrary,
  sharedSkillDraft,
  skillCopy,
  type SkillDraft,
} from "@t3tools/client-runtime/sharedSkills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { useMessages } from "gt-react-native";
import { AppTextInput } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { projectEnvironment } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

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

  const editor = draft && library.editor(hosts, draft, change, m);
  return (
    <SettingsSection
      title={m(skillCopy.title)}
      footer={m(skillCopy.description)}
      problem={editor?.notice || undefined}
      separated
    >
      {draft && editor ? (
        <>
          <AppTextInput
            accessibilityLabel={m(skillCopy.name)}
            placeholder={m(skillCopy.name)}
            value={draft.name}
            editable={!draft.busy && !draft.editing}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(name) => editor.patch({ name })}

            className="min-h-12 px-4 py-3 text-base text-foreground"
          />
          {editor.choices.map((item) => (
            <ListActionRow
              key={item.path}
              icon="plus"
              label={item.label}
              disabled={!!draft.busy}
              onPress={() => void editor.load(item)}
            />
          ))}
          <AppTextInput
            accessibilityLabel={m(skillCopy.instructions)}
            placeholder={m(skillCopy.instructions)}
            value={draft.instructions}
            editable={!draft.busy}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(instructions) => editor.patch({ instructions })}
            multiline
            className="min-h-28 px-4 py-3 text-base text-foreground"
          />
          <SettingsSwitchRow
            label={m(skillCopy.always)}
            value={draft.always}
            disabled={!!draft.busy}
            onValueChange={(always) => editor.patch({ always })}
          />
          <SettingsSwitchRow
            label={m(skillCopy.global)}
            subtitle={editor.targets}
            value={draft.everywhere}
            disabled={!!draft.busy}
            onValueChange={(everywhere) => editor.patch({ everywhere })}
          />
          <ListActionRow
            icon="checkmark"
            label={m(skillCopy.save)}
            disabled={!editor.canSave}
            onPress={() => void editor.save()}
          />
          <ListActionRow
            icon="xmark"
            label={m(skillCopy.cancel)}
            disabled={!!draft.busy}
            onPress={() => change(null)}
          />
          {draft.editing && (
            <ListActionRow
              icon="trash"
              tone="danger"
              label={m(draft.removing ? skillCopy.confirm : skillCopy.remove)}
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
                  <ListActionRow
                    key={`${host.environmentId}:${name}`}
                    icon="pencil"
                    label={`$mind:${name}`}
                    description={`${host.label} · ${m(skill.always ? skillCopy.always : skillCopy.manual)}`}
                    disabled={!host.editable}
                    onPress={() => change(sharedSkillDraft(host.environmentId, name, skill))}
                  />
                )),
                <ListActionRow
                  key={host.environmentId}
                  icon="plus"
                  label={m(skillCopy.add)}
                  description={host.label}
                  disabled={!host.editable}
                  onPress={() => change(library.begin(host))}
                />,
              ],
        )
      )}
    </SettingsSection>
  );
}
