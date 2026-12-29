import { SharedSkill, SharedSkillName, SharedSkills } from "@t3tools/contracts/agentTools";
import {
  AuthFilesystemReadScope,
  AuthSettingsWriteScope,
  sessionGrantsScope,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import type { ServerConfig } from "@t3tools/contracts/server";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg } from "gt-i18n";

import {
  connectionCatalogDisplayUrl,
  type EnvironmentPresentation,
} from "./connection/presentation.ts";
import { settingsScopeEnvironmentLabel } from "./state/sharedSettings.ts";
import {
  isProviderSkillUserInvocable,
  providerSkillHasFile,
  providerSkillInstructions,
} from "./providerSkills.ts";
import type { createProjectEnvironmentAtoms } from "./state/projectCommands.ts";
import { executeAtomQuery, runAtomCommand } from "./state/runtime.ts";
import type { createServerEnvironmentAtoms } from "./state/server.ts";
import type { createEnvironmentSessionAtoms } from "./state/session.ts";

export const skillCopy = {
  title: msg("Shared skills"),
  description: msg(
    "Search by name or paste a skill to use with any agent. Only the instructions are copied, without scripts or hooks.",
  ),
  add: msg("Add skill"),
  name: msg("Skill name"),
  instructions: msg("Instructions or SKILL.md"),
  always: msg("Load at session start"),
  manual: msg("On request"),
  global: msg("All connected environments"),
  readError: msg("Could not read this skill. Paste its instructions instead."),
  saveError: msg("Could not save changes on"),
  invalid: msg(
    "Use a lowercase name starting with a letter and up to 32,768 characters of instructions.",
  ),
  full: msg("An environment allows up to 48 skills and 65,536 characters in total."),
  overwrite: msg("Saving will replace the skill with this name on the selected environments."),
  blocked: msg("You cannot edit skills on all selected environments."),
  remove: msg("Remove skill"),
  confirm: msg("Confirm removal"),
  cancel: msg("Cancel"),
  save: msg("Save"),
};

interface SkillHost {
  environmentId: EnvironmentId;
  displayUrl: string | null;
  label: string;
  config: ServerConfig;
  editable: boolean;
  readable: boolean;
}

export type SkillDraft = {
  source: EnvironmentId;
  editing: boolean;
  name: string;
  instructions: string;
  always: boolean;
  everywhere: boolean;
  removing?: boolean;
  busy?: boolean;
  error?: string;
};

export function sharedSkillDraft(
  source: EnvironmentId,
  name = "",
  skill?: SharedSkill,
): SkillDraft {
  return {
    source,
    editing: skill !== undefined,
    name,
    instructions: skill?.instructions ?? "",
    always: skill?.always ?? true,
    everywhere: false,
  };
}

export function sharedSkillTargets<T extends { environmentId: EnvironmentId }>(
  hosts: readonly T[],
  draft: SkillDraft,
) {
  const source = hosts.find((host) => host.environmentId === draft.source);
  return source === undefined ? [] : draft.everywhere ? hosts : [source];
}

const skillNameIsValid = Schema.is(SharedSkillName);
const skillIsValid = Schema.is(SharedSkill);
const libraryIsValid = Schema.is(SharedSkills);

type SkillChoice = { path: string; name: string; label: string; manualOnly: boolean };

function suggestions(host: SkillHost, draft: SkillDraft) {
  if (!host.readable || draft.editing || draft.instructions) return [];
  const found = new Map<string, SkillChoice>();
  for (const provider of host.config.providers) {
    if (!provider.enabled) continue;
    const skills = [
      ...provider.skills,
      ...(provider.workspaceSnapshots ?? []).flatMap((snapshot) => snapshot.skills),
    ];
    for (const skill of skills) {
      if (
        !isProviderSkillUserInvocable(skill) ||
        !providerSkillHasFile(skill) ||
        found.has(skill.path)
      )
        continue;
      if (!skill.name.toLowerCase().includes(draft.name.toLowerCase().trim())) continue;
      const name = skill.name.toLowerCase();
      found.set(skill.path, {
        path: skill.path,
        name,
        manualOnly: skill.userInvocationOnly === true,
        label: `${skill.name} · ${provider.displayName ?? provider.instanceId}`,
      });
      if (found.size === 6) return [...found.values()];
    }
  }
  return [...found.values()];
}

export function createSharedSkillLibrary(input: {
  registry: AtomRegistry.AtomRegistry;
  presentations: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
  sessions: Pick<ReturnType<typeof createEnvironmentSessionAtoms>, "sessionStateAtom">;
  server: Pick<
    ReturnType<typeof createServerEnvironmentAtoms>,
    "configValueAtom" | "mcpGatewaySignInStart" | "updateSettings" | "refreshProviders"
  >;
  projects: Pick<ReturnType<typeof createProjectEnvironmentAtoms>, "readFile">;
}) {
  const hostsAtom = Atom.make((get) => {
    const hosts: SkillHost[] = [];
    for (const [id, presentation] of get(input.presentations)) {
      if (presentation.connection.phase !== "connected") continue;
      const config = get(input.server.configValueAtom(id));
      if (!config) continue;
      const session = AsyncResult.getOrElse(get(input.sessions.sessionStateAtom(id)), () => null);
      const manage = get(input.server.mcpGatewaySignInStart.permissionAtom(id));
      hosts.push({
        environmentId: id,
        displayUrl: connectionCatalogDisplayUrl(presentation.entry),
        config,
        label: presentation.entry.target.label,
        editable: manage && !!session && sessionGrantsScope(session, AuthSettingsWriteScope),
        readable: manage && !!session && sessionGrantsScope(session, AuthFilesystemReadScope),
      });
    }
    return hosts.map((host) => ({ ...host, label: settingsScopeEnvironmentLabel(host, hosts) }));
  });

  const quiet = { reportFailure: false, reportDefect: false };
  function begin(host: SkillHost) {
    if (host.readable) {
      for (const { enabled, installed, instanceId } of host.config.providers) {
        if (enabled && installed)
          void runAtomCommand(
            input.registry,
            input.server.refreshProviders,
            {
              environmentId: host.environmentId,
              input: { instanceId, cwd: host.config.cwd },
            },
            quiet,
          );
      }
    }
    return sharedSkillDraft(host.environmentId);
  }

  function editor(
    hosts: SkillHost[],
    draft: SkillDraft,
    change: (value: SkillDraft | null) => void,
    resolve: (message: string) => string,
  ) {
    const host = hosts.find((entry) => entry.environmentId === draft.source);
    if (!host) return null;
    const targets = sharedSkillTargets(hosts, draft);
    const name = draft.name.trim();
    const skill = {
      always: draft.always,
      instructions: maskMarkdownFrontmatter(draft.instructions).trim(),
    };
    const blocked = targets.some(
      (target) =>
        !target.editable ||
        isManagedSettingPath(target.config.managedPolicy, `sharedSkills.${name}`),
    );
    const issue =
      !skillNameIsValid(name) || !skillIsValid(skill)
        ? skillCopy.invalid
        : targets.some(
              (target) =>
                !libraryIsValid({ ...target.config.settings.sharedSkills, [name]: skill }),
            )
          ? skillCopy.full
          : null;
    const overwrite = targets.some(
      (target) =>
        (!draft.editing || target.environmentId !== host.environmentId) &&
        Object.hasOwn(target.config.settings.sharedSkills, name),
    );
    const patch = (update: Partial<SkillDraft>) =>
      change({ ...draft, error: "", removing: false, ...update });
    const load = async (item: SkillChoice) => {
      patch({ busy: true });
      const result = await executeAtomQuery(
        input.registry,
        input.projects.readFile({
          environmentId: host.environmentId,
          input: { cwd: host.config.cwd, relativePath: item.path },
        }),
        { refresh: true, signal: AbortSignal.timeout(15_000) },
      );
      const instructions =
        result._tag === "Success" ? providerSkillInstructions(result.value) : null;
      if (!instructions) patch({ error: resolve(skillCopy.readError) });
      else patch({ name: item.name, instructions, always: draft.always && !item.manualOnly });
    };
    const save = async (remove = false) => {
      if (blocked || draft.busy || (remove ? !draft.removing || !draft.editing : issue !== null))
        return;
      patch({ busy: true });
      const failures = await Promise.all(
        targets.map(async (target) => {
          const result = await runAtomCommand(
            input.registry,
            input.server.updateSettings,
            {
              environmentId: target.environmentId,
              input: { patch: { sharedSkills: { [name]: remove ? null : skill } } },
            },
            quiet,
          );
          if (result._tag === "Failure") return target.label;
          const saved = result.value.sharedSkills[name];
          return (
            remove
              ? !saved
              : saved?.instructions === skill.instructions && saved.always === skill.always
          )
            ? null
            : target.label;
        }),
      );
      const failed = failures.filter((entry) => entry !== null);
      if (failed.length === 0) change(null);
      else patch({ error: `${resolve(skillCopy.saveError)} ${failed.join(", ")}` });
    };
    return {
      patch,
      save,
      load,
      blocked,
      canSave: !blocked && !draft.busy && !issue,
      targets: targets.map((target) => target.label).join(", "),
      notice:
        draft.error ||
        (blocked
          ? resolve(skillCopy.blocked)
          : issue && draft.instructions && name
            ? resolve(issue)
            : overwrite
              ? resolve(skillCopy.overwrite)
              : ""),
      choices: suggestions(host, draft),
    };
  }

  return { hostsAtom, begin, editor };
}
