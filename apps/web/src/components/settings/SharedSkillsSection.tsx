import { useAtomValue } from "@effect/atom-react";
import {
  createSharedSkillLibrary,
  sharedSkillDraft,
  skillCopy,
  type SkillDraft,
} from "@t3tools/client-runtime/sharedSkills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentPresentations } from "../../state/presentation";
import { projectEnvironment } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const library = createSharedSkillLibrary({
  registry: appAtomRegistry,
  presentations: environmentPresentations.presentationsAtom,
  sessions: environmentSession,
  server: serverEnvironment,
  projects: projectEnvironment,
});

export function SharedSkillsSection({ environmentId }: { environmentId: EnvironmentId }) {
  const hosts = useAtomValue(library.hostsAtom);
  const [draft, change] = useState<SkillDraft | null>(null);
  const m = useMessages();
  const gt = useGT();
  const host = hosts.find((entry) => entry.environmentId === environmentId);
  if (!host) return null;
  const editor = draft && library.editor(hosts, draft, change, m);
  return (
    <SettingsSection
      id="shared-skills"
      title={m(skillCopy.title)}
      description={m(skillCopy.description)}
      headerAction={
        !draft && (
          <Button
            size="sm"
            variant="outline"
            disabled={!host.editable}
            onClick={() => change(library.begin(host))}
          >
            <PlusIcon />
            {m(skillCopy.add)}
          </Button>
        )
      }
    >
      {draft && editor ? (
        <div className="flex flex-col gap-3 px-3 py-4 sm:px-4">
          <label className="flex flex-col gap-1.5 text-sm">
            {m(skillCopy.name)}
            <Input
              value={draft.name}
              placeholder="using-superpowers"
              disabled={draft.busy || draft.editing}
              onChange={(event) => editor.patch({ name: event.target.value })}
            />
          </label>
          {editor.choices.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {editor.choices.map((item) => (
                <Button
                  key={item.path}
                  variant="outline"
                  size="sm"
                  disabled={draft.busy}
                  onClick={() => void editor.load(item)}
                >
                  <span className="max-w-64 truncate">{item.label}</span>
                </Button>
              ))}
            </div>
          )}
          <label className="flex flex-col gap-1.5 text-sm">
            {m(skillCopy.instructions)}
            <Textarea
              rows={7}
              value={draft.instructions}
              disabled={draft.busy}
              onChange={(event) => editor.patch({ instructions: event.target.value })}
            />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            {m(skillCopy.always)}
            <Switch
              aria-label={m(skillCopy.always)}
              checked={draft.always}
              disabled={draft.busy}
              onCheckedChange={(always) => editor.patch({ always })}
            />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>
              {m(skillCopy.global)}
              <span className="block break-words text-xs text-muted-foreground">
                {editor.targets}
              </span>
            </span>
            <Switch
              aria-label={m(skillCopy.global)}
              checked={draft.everywhere}
              disabled={draft.busy}
              onCheckedChange={(everywhere) => editor.patch({ everywhere })}
            />
          </label>
          {editor.notice && (
            <p role="status" className="text-sm text-warning">
              {editor.notice}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {draft.editing && (
              <div className="mr-auto">
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={editor.blocked || draft.busy}
                  onClick={() =>
                    draft.removing ? void editor.save(true) : editor.patch({ removing: true })
                  }
                >
                  {m(draft.removing ? skillCopy.confirm : skillCopy.remove)}
                </Button>
              </div>
            )}
            <Button size="sm" variant="ghost" disabled={draft.busy} onClick={() => change(null)}>
              {m(skillCopy.cancel)}
            </Button>
            <Button size="sm" disabled={!editor.canSave} onClick={() => void editor.save()}>
              {m(skillCopy.save)}
            </Button>
          </div>
        </div>
      ) : (
        Object.entries(host.config.settings.sharedSkills).map(([name, skill]) => (
          <SettingsRow
            key={name}
            title={`$mind:${name}`}
            description={m(skill.always ? skillCopy.always : skillCopy.manual)}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={!host.editable}
                onClick={() => change(sharedSkillDraft(host.environmentId, name, skill))}
              >{gt`Edit`}</Button>
            }
          />
        ))
      )}
    </SettingsSection>
  );
}
