import { useAtomValue } from "@effect/atom-react";
import {
  workflowIssueActivity,
  workflowIssueKey,
  workflowIssueLink,
} from "@t3tools/client-runtime/workflows";
import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import {
  issueDisplayKey,
  kanbanCardPresentation,
} from "@t3tools/client-runtime/issue-presentation";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useGT, useMessages, plural, part } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ListRowLabel } from "../pull-requests/PullRequestListRow";
import { PullRequestAvatar } from "../pull-requests/PullRequestPresentation";
import {
  selectedThreadRowColors,
  THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE,
  THREAD_LIST_SIDEBAR_ROW_STYLE,
} from "../threads/thread-list-row-appearance";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { serverEnvironment } from "../../state/server";
import { WORKFLOW_TONE_CLASS } from "../workflows/WorkflowsScreen";
import { issueStatus } from "./issuePresentation";

/** What a workflow is doing with this card now. Reads the live runs itself, so only it redraws. */
function KanbanCardActivity(props: { readonly item: EnvironmentIssueEntry }) {
  const m = useMessages();
  const navigation = useNavigation();
  const runs = useAtomValue(serverEnvironment.workflowRunsByIssueLive(props.item.environmentId));
  const node = runs.get(workflowIssueKey(props.item));
  if (node === undefined) return null;
  const { label, tone } = workflowIssueActivity(node, m);
  const url = workflowIssueLink(node);
  return (
    <Pressable
      accessibilityRole={url === null ? "button" : "link"}
      hitSlop={8}
      onPress={() => {
        if (url !== null) return void tryOpenExternalUrl(url);
        navigation.dispatch(
          StackActions.push("WorkflowRun", {
            environmentId: props.item.environmentId,
            runId: node.run.runId,
          }),
        );
      }}
      className="flex-row items-center gap-1.5 self-start active:opacity-70"
    >
      {tone === "working" ? <AppActivityIndicator size="small" /> : null}
      <Text
        numberOfLines={1}
        className={cn("shrink text-xs font-semibold", WORKFLOW_TONE_CLASS[tone])}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export const IssueListRow = memo(function IssueListRow(props: {
  readonly item: EnvironmentIssueEntry;
  readonly kanban?: boolean;
  readonly onSelect: (item: EnvironmentIssueEntry) => void;
  readonly selected: boolean;
  readonly sidebar: boolean;
}) {
  const gt = useGT();
  const { item } = props;
  const foreground = props.selected
    ? selectedThreadRowColors.foregroundClassName
    : props.sidebar
      ? "text-drawer-foreground"
      : "text-foreground";
  const muted = props.selected
    ? selectedThreadRowColors.mutedForegroundClassName
    : props.sidebar
      ? "text-drawer-foreground-muted"
      : "text-foreground-muted";
  const status = issueStatus(item.state);
  if (props.kanban) {
    const card = kanbanCardPresentation(item);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: props.selected }}
        onPress={() => props.onSelect(item)}
        className={cn(
          "mx-3 my-1 gap-2 rounded-xl border border-border-subtle p-3",
          props.selected ? "bg-thread-selected" : "bg-grouped-card active:bg-row-hover",
        )}
      >
        <View className="flex-row items-center gap-2">
          <View className="size-8 items-center justify-center rounded-lg bg-row-hover">
            <Text className={cn("text-xs font-semibold", foreground)}>{card.initials}</Text>
          </View>
          <View className="flex-1">
            <Text className={cn("font-semibold", foreground)} numberOfLines={1}>
              {card.name}
            </Text>
            <Text className={cn("text-xs", muted)} numberOfLines={1}>
              {card.code} · {item.state.name}
            </Text>
          </View>
        </View>
        <Text numberOfLines={2} className={cn("text-sm font-semibold", foreground)}>
          {card.title}
        </Text>
        <KanbanCardActivity item={item} />
        <View className="flex-row items-center gap-1 border-t border-border-subtle pt-2">
          <SymbolView name="bubble.left" size={14} tintColorClassName={status.tint} />
          <Text className={cn("text-xs", muted)}>{item.commentCount}</Text>
        </View>
      </Pressable>
    );
  }
  return (
    <View style={props.sidebar ? THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: props.selected }}
        accessibilityLabel={[
          gt`Issue ${{ key: item.displayKey }}`,
          item.title,
          status.label,
          gt`by ${{ author: item.author?.login ?? gt`unknown author` }}`,
          item.labels.length ? item.labels.map((label) => label.name).join(", ") : null,
          item.commentCount
            ? gt`${plural(
                { count: item.commentCount },
                {
                  one: part`${{ count: item.commentCount }} comment`,
                  other: part`${{ count: item.commentCount }} comments`,
                },
              )}`
            : null,
        ]
          .filter(Boolean)
          .join(", ")}
        onPress={() => props.onSelect(item)}
        style={props.sidebar ? THREAD_LIST_SIDEBAR_ROW_STYLE : undefined}
        className={cn(
          "flex-row gap-3 overflow-hidden",
          !props.sidebar && "px-4 active:bg-row-hover",
          props.sidebar && "bg-drawer",
          props.sidebar && !props.selected && "active:bg-thread-hover",
          props.selected && "bg-thread-selected",
        )}
      >
        <View className={cn("self-start", props.sidebar ? "pt-0.5" : "pt-2.5")}>
          <SymbolView name={status.icon} size={20} tintColorClassName={status.tint} />
        </View>
        <View
          className={cn(
            "min-w-0 flex-1 gap-1",
            !props.sidebar && "border-b border-border-subtle py-2.5",
          )}
        >
          <View className="flex-row items-center gap-1.5">
            <PullRequestAvatar actor={item.author} size={16} />
            <Text className={cn("min-w-0 flex-1 text-xs", muted)} numberOfLines={1}>
              {issueDisplayKey(item)}
            </Text>
            <Text className={cn("text-2xs tabular-nums", muted)}>
              <RelativeTime timestamp={item.updatedAt} />
            </Text>
          </View>
          <Text
            className={cn("text-base leading-5 font-t3-medium", foreground)}
            numberOfLines={2}
            ellipsizeMode="tail"
          >
            {item.title}
          </Text>
          {item.labels.length > 0 || item.commentCount > 0 ? (
            <View className="flex-row items-center gap-1.5">
              <View className="min-w-0 flex-1 flex-row items-center gap-1">
                {item.labels.slice(0, 2).map((label) => (
                  <ListRowLabel key={label.name} label={label} textClassName={muted} />
                ))}
                {item.labels.length > 2 ? (
                  <Text className={cn("shrink-0 text-2xs", muted)}>+{item.labels.length - 2}</Text>
                ) : null}
              </View>
              {item.commentCount > 0 ? (
                <View className="shrink-0 flex-row items-center gap-1">
                  <SymbolView name="bubble.left" size={12} tintColorClassName="accent-icon-muted" />
                  <Text className={cn("text-2xs tabular-nums", muted)}>{item.commentCount}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
});
