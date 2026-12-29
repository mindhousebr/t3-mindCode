import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import type { StaticScreenProps } from "@react-navigation/native";
import {
  boundIssueTrackerScopes,
  issueTrackerBindInput,
  issueTrackerBindingFor,
  issueTrackerBindings,
  issueTrackerScopeCode,
  issueTrackerScopeOptions,
  matchingIssueTrackerScopes,
} from "@t3tools/client-runtime/state/issue-trackers";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Platform } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { useSearchListBottomInset } from "../../components/ui/useBarInset";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useProjects } from "../../state/entities";
import { issueTrackerEnvironment } from "../../state/issueTrackers";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "./components/SettingsScreen";

/** The searchable checklist of a tracker's scopes one project reads. */
export function IssueTrackerProjectScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly tracker: string;
  readonly accountId?: string;
  readonly projectId: ProjectId;
}>) {
  const gt = useGT();
  const { environmentId, projectId, accountId } = route.params;
  const list = useEnvironmentQuery(
    issueTrackerEnvironment.connections({ environmentId, input: {} }),
  );
  const canEdit = useAtomValue(issueTrackerEnvironment.bindProject.permissionAtom(environmentId));
  const bind = useAtomCommand(issueTrackerEnvironment.bindProject, {
    label: "bind project to issue tracker",
  });
  const project = useProjects().find(
    (entry) => entry.environmentId === environmentId && entry.id === projectId,
  );
  const tracker = [...(list.data?.trackers ?? []), ...(list.data?.accounts ?? [])].find(
    (entry) => entry.tracker === route.params.tracker && entry.accountId === accountId,
  );
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ReadonlyArray<string> | null>(null);
  const [saving, setSaving] = useState(false);
  if (picked !== null && !saving && !list.isPending && list.error === null) setPicked(null);
  const search = {
    value: query,
    onChangeText: setQuery,
    placeholder: gt`Search by name`,
    clearAccessibilityLabel: gt`Clear search`,
    mode: "inline" as const,
    compactToolbar: true,
  };
  const paddingBottom = useSearchListBottomInset(search);
  const title = project?.title ?? gt`Issue tracker`;
  if (!tracker || !project) {
    return (
      <SettingsScreen title={title}>
        <Text className="p-5 text-base text-foreground-muted">
          <T>Connect this environment to change its settings.</T>
        </Text>
      </SettingsScreen>
    );
  }

  const value =
    picked ?? boundIssueTrackerScopes(tracker, issueTrackerBindings(list.data)[projectId]);
  const busy = saving || (picked !== null && list.isPending);
  const rows = matchingIssueTrackerScopes(issueTrackerScopeOptions(tracker, value), query);
  const toggle = async (key: string) => {
    if (!canEdit || busy) return;
    const next = value.includes(key) ? value.filter((scope) => scope !== key) : [...value, key];
    setSaving(true);
    setPicked(next);
    const result = await bind({
      environmentId,
      input: issueTrackerBindInput(
        projectId,
        tracker,
        issueTrackerBindingFor(tracker, value, next),
      ),
    });
    if (result._tag !== "Success") setPicked(null);
    setSaving(false);
  };

  return (
    <SettingsScreen title={title} search={search}>
      <LegendList
        renderScrollComponent={NativeScrollView}
        data={rows}
        keyExtractor={(scope) => scope.key}
        extraData={value}
        estimatedItemSize={56}
        recycleItems
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom }}
        ListEmptyComponent={
          <Text className="p-5 text-center text-sm text-foreground-muted">
            {gt`Nothing matches that.`}
          </Text>
        }
        renderItem={({ item, index }) => {
          const code = issueTrackerScopeCode(item);
          return (
            <SelectionRow
              title={item.name}
              {...(code === null ? {} : { subtitle: code })}
              role="checkbox"
              selected={value.includes(item.key)}
              disabled={!canEdit || !item.addable}
              isFirst={index === 0}
              isLast={index === rows.length - 1}
              onPress={() => void toggle(item.key)}
            />
          );
        }}
      />
    </SettingsScreen>
  );
}
