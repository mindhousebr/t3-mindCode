import type { DeliveryEnvironment, ProjectDelivery } from "@t3tools/contracts/settings";
import { detectDeliveryEnvironments } from "@t3tools/shared/deliveryDetection";
import { msg, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useProjectDirectoryFiles } from "../files/projectFilesQueryState";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useScopedSettingsWriteAllowed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const EMPTY_ENVIRONMENT: DeliveryEnvironment = { branch: "", workflow: "", url: "" };
const KEYS = ["delivery"] as const;
const FIELDS = [
  { key: "branch", label: msg("Branch") },
  { key: "workflow", label: msg("Deploy workflow file") },
  { key: "url", label: msg("Address to test") },
] as const;

const environmentReady = (value: DeliveryEnvironment) =>
  FIELDS.every(({ key }) => value[key].trim() !== "");
const deliveryReady = (value: ProjectDelivery) =>
  /^[\w.-]+\/[\w.-]+$/u.test(value.repository.trim()) &&
  environmentReady(value.homologation) &&
  environmentReady(value.production) &&
  value.homologation.branch.trim() !== value.production.branch.trim();

/** Where the card pipeline deploys this project, for testing and then for production. */
export function ProjectDeliverySettings({
  members,
}: {
  members: ReadonlyArray<SidebarProjectGroupMember>;
}) {
  const { targets } = useSettingsScope();
  const saved = useScopedSettings((settings) => settings.delivery);
  // Another project, or a value saved elsewhere, starts the form over.
  const formKey = `${targets.map((t) => `${t.environmentId}:${t.projectId}`).join()} ${JSON.stringify(saved)}`;
  const checkout =
    members.find((member) =>
      targets.some((t) => t.environmentId === member.environmentId && t.projectId === member.id),
    ) ?? members[0];
  const [host, ...path] = checkout?.repositoryIdentity?.canonicalKey.split("/") ?? [];
  const detected = detectDeliveryEnvironments(
    useProjectDirectoryFiles(
      checkout?.environmentId ?? null,
      checkout?.workspaceRoot ?? "",
      ".github/workflows",
    ),
  );
  if (members.every((member) => member.isScratch)) return null;
  return (
    <DeliveryForm
      key={formKey}
      detected={detected}
      saved={
        saved ?? {
          enabled: false,
          repository: host === "github.com" ? path.join("/") : "",
          homologation: EMPTY_ENVIRONMENT,
          production: EMPTY_ENVIRONMENT,
        }
      }
    />
  );
}

/** Fills only an environment nobody has started, so a detected value never replaces a typed one. */
const withDetected = (
  value: DeliveryEnvironment,
  detected: Partial<DeliveryEnvironment> | undefined,
) => (FIELDS.every(({ key }) => value[key] === "") ? { ...value, ...detected } : value);

function DeliveryForm({
  saved,
  detected,
}: {
  saved: ProjectDelivery;
  detected: ReturnType<typeof detectDeliveryEnvironments>;
}) {
  const gt = useGT();
  const id = useId();
  const canWrite = useScopedSettingsWriteAllowed();
  const mixed = useScopedSettingsMixed(KEYS);
  const updateSettings = useUpdateScopedSettings();
  const [edited, setDraft] = useState<ProjectDelivery | null>(null);
  const draft = edited ?? {
    ...saved,
    homologation: withDetected(saved.homologation, detected.homologation),
    production: withDetected(saved.production, detected.production),
  };
  const ready = deliveryReady(draft);
  const dirty = edited !== null && JSON.stringify(edited) !== JSON.stringify(saved);
  const save = (delivery: ProjectDelivery) => updateSettings({ delivery });

  return (
    <SettingsSection id="project-delivery" title={gt`Card pipeline`}>
      <SettingsRow
        serverScoped
        settingKeys={KEYS}
        mixed={mixed}
        title={gt`Work on Kanban cards`}
        description={gt`Cards assigned to the connected Kanban account are developed, sent for testing, and released using the environments below.`}
        status={
          ready
            ? undefined
            : gt`Fill in both environments, with different branches, to turn this on.`
        }
        control={
          <Switch
            aria-label={gt`Work on Kanban cards`}
            checked={saved.enabled}
            disabled={!canWrite || (!saved.enabled && !ready)}
            onCheckedChange={(enabled) => save({ ...draft, enabled })}
          />
        }
      />
      <SettingsRow
        serverScoped
        settingKeys={KEYS}
        title={gt`GitHub repository`}
        description={gt`Owner and name, such as acme/shop.`}
        control={
          <Input
            dir="ltr"
            aria-label={gt`GitHub repository`}
            autoCapitalize="none"
            spellCheck={false}
            disabled={!canWrite}
            value={draft.repository}
            onChange={(event) => setDraft({ ...draft, repository: event.target.value })}
          />
        }
      />
      <EnvironmentRow
        id={`${id}-homologation`}
        title={gt`Testing environment`}
        description={gt`Pull requests go to this branch. The card moves to testing once it is deployed.`}
        placeholder={{ branch: "develop", workflow: "deploy-develop.yml", url: "https://" }}
        value={draft.homologation}
        disabled={!canWrite}
        onChange={(homologation) => setDraft({ ...draft, homologation })}
      />
      <EnvironmentRow
        id={`${id}-production`}
        title={gt`Production environment`}
        description={gt`Moving a tested card to the production column releases it to this branch.`}
        placeholder={{ branch: "prod", workflow: "deploy-prod.yml", url: "https://" }}
        value={draft.production}
        disabled={!canWrite}
        onChange={(production) => setDraft({ ...draft, production })}
      />
      {dirty ? (
        <div className="flex justify-end gap-2 px-3 py-2.5 sm:px-4">
          <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
            {gt`Cancel`}
          </Button>
          <Button
            size="sm"
            disabled={!canWrite || (saved.enabled && !ready)}
            onClick={() => save(draft)}
          >
            {gt`Save`}
          </Button>
        </div>
      ) : null}
    </SettingsSection>
  );
}

function EnvironmentRow({
  id,
  title,
  description,
  placeholder,
  value,
  disabled,
  onChange,
}: {
  id: string;
  title: string;
  description: string;
  placeholder: DeliveryEnvironment;
  value: DeliveryEnvironment;
  disabled: boolean;
  onChange: (value: DeliveryEnvironment) => void;
}) {
  const m = useMessages();
  return (
    <SettingsRow serverScoped settingKeys={KEYS} title={title} description={description}>
      <div
        role="group"
        aria-label={title}
        className="mt-3 grid gap-3 pb-3.5 @min-[32rem]/settings-row:grid-cols-3"
      >
        {FIELDS.map(({ key, label }) => (
          <div key={key} className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-${key}`}>{m(label)}</Label>
            <Input
              id={`${id}-${key}`}
              dir="ltr"
              autoCapitalize="none"
              spellCheck={false}
              disabled={disabled}
              placeholder={placeholder[key]}
              value={value[key]}
              onChange={(event) => onChange({ ...value, [key]: event.target.value })}
            />
          </div>
        ))}
      </div>
    </SettingsRow>
  );
}
