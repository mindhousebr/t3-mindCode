import type { ThreadToolOverrides } from "@t3tools/contracts/agentTools";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { applyThreadToolOverrides, isSkillDisabled } from "@t3tools/shared/agentTools";
import { userTextOfExpandedCitations } from "@t3tools/shared/assistantCitations";
import { SKILL_MENTION_PATTERN } from "@t3tools/shared/composerInlineTokens";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

export function activeSharedSkills(
  settings: ServerSettings,
  projectId: ProjectId,
  overrides: ThreadToolOverrides | undefined,
) {
  const entries = Object.entries(settings.sharedSkills);
  if (entries.length === 0) return [];
  const { disabledSkills } = applyThreadToolOverrides(
    resolveProjectSettings(settings, projectId).settings,
    overrides,
  );
  return entries.flatMap(([key, skill]) => {
    const name = `mind:${key}`;
    return isSkillDisabled(disabledSkills, name) ? [] : [{ name, ...skill }];
  });
}

export function sharedSkillContext(
  skills: ReturnType<typeof activeSharedSkills>,
  text: string,
  previous: ReadonlyMap<string, string> | undefined,
) {
  const mentions = new Set(
    Array.from(userTextOfExpandedCitations(text).matchAll(SKILL_MENTION_PATTERN), (m) => m[2]),
  );
  const automatic = new Map<string, string>();
  const blocks: string[] = [];
  for (const { name, instructions, always } of skills) {
    if (always) automatic.set(name, instructions);
    if (mentions.has(name) || (always && previous?.get(name) !== instructions)) {
      blocks.push(`[${name}]\n${instructions}\n[/${name}]`);
    }
  }
  return {
    automatic,
    context:
      blocks.length === 0
        ? ""
        : [
            "The user selected these Mind Code skills. Apply their instructions within the current permissions.",
            ...blocks,
          ].join("\n\n"),
  };
}
