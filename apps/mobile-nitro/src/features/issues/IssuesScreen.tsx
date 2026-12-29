import { useAtom, useAtomSubscribe, useAtomValue } from "@effect/atom-react";
import {
  continueIssuePage,
  type EnvironmentIssueEntry,
  groupIssues,
  kanbanListInput,
  kanbanPages,
  kanbanMobileList,
  kanbanNewCard,
  MIND_KANBAN_NAME,
  type KanbanProject,
  type HeldIssuePage,
  holdIssuePages,
  issueFilterScopes,
  issueOrder,
  issueProjectChoiceKey,
  issueProjectChoices,
  type IssueProjectFilter,
} from "@t3tools/client-runtime/issue-list";
import {
  issueKeyIncludesScope,
  issueScopeLabel,
  kanbanCardPresentation,
} from "@t3tools/client-runtime/issue-presentation";
import type { MergedIssueList } from "@t3tools/client-runtime/state/issues";
import {
  workflowIssueActivity,
  workflowIssueKey,
  workflowIssueLink,
} from "@t3tools/client-runtime/workflows";
import { issueTrackerDetailText } from "@t3tools/client-runtime/state/issue-trackers";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  IssueInvolvement,
  IssueListInput,
  IssueListSort,
  IssueListState,
} from "@t3tools/contracts/issue";
import { msg, type Msg } from "gt-i18n";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { ListDataSource, List, type ListRenderers, Text, TextInput, View } from "nitro-ui-renderer";

import { type MessageResolver, m as mNow, useMessages } from "../../i18n/messages.ts";
import { useSelectedSplitDetail } from "../../navigation/rootNavigation.ts";
import { selectSplitDetail, useIsSplitExpanded, useSplitRole } from "../../navigation/splitView.ts";
import type { DetailRoutes } from "../../routes.ts";
import {
  commandError,
  type ForgeEnvironment,
  forgeEnvironmentsAtom,
  issues,
  formatQueryError,
  mergedIssueLists,
} from "../../state/forge.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { appReturningAtom, environmentProjects } from "../../state/threads.ts";
import { Icon } from "../../ui/Icon.tsx";
import { ButtonChip, ChipRow, FilterMenuChip } from "../../ui/MenuChips.tsx";
import { filterGroup, NavigationBar } from "../../ui/NavigationBar.tsx";
import { useForgeListTitle } from "../forge/forgeList.tsx";
import { useTheme } from "../../ui/theme.ts";
import {
  FORGE_LIST_SKELETON_ROWS,
  ForgeListMoreRow,
  ForgeListNotice,
  ForgeListRow,
  ForgeListRowSkeleton,
} from "../forge/ForgeListRow.tsx";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { SavedViewsChip } from "../forge/SavedViews.tsx";
import { toneColor } from "../pull-requests/pullRequestPresentation.ts";
import { issueListFiltersAtom } from "./issueListFilters.ts";
import { refreshIssueLists } from "./issueAccess.ts";
import { openUrl } from "../../platform/native.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { issueStatus } from "./issuePresentation.ts";
import { issueViewMatches, type IssueSavedViewScope } from "./issueSavedViews.ts";
import { useListBottomPadding } from "../../ui/bottomInsets.ts";
import { useSafeArea } from "../../ui/safeArea.ts";
import { serverEnvironment } from "../../state/server.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { workflowToneColor } from "../workflows/WorkflowStepCard.tsx";

type Rows = {
  filters: { readonly node: ReactNode };
  issue: {
    readonly entry: EnvironmentIssueEntry;
    readonly kanban: boolean;
    readonly selected: boolean;
  };
  skeleton: { readonly index: number };
  notice: { readonly message: string };
  message: { readonly icon: string; readonly title: string; readonly detail: string };
  more: { readonly loading: boolean; readonly failure: string | null };
};

const STATES: ReadonlyArray<{ value: IssueListState; label: string | Msg }> = [
  { value: "open", label: msg({ context: "issue state" })`Open` },
  { value: "closed", label: msg({ context: "issue state" })`Closed` },
  { value: "all", label: msg("All states") },
];
const INVOLVEMENT: ReadonlyArray<{ value: IssueInvolvement; label: string | Msg }> = [
  { value: "all", label: msg({ context: "issue filter" })`Everyone` },
  { value: "assigned", label: msg("Assigned to you") },
  { value: "authored", label: msg("Opened by you") },
  { value: "mentioned", label: msg("Mentioning you") },
];
const SORTS: ReadonlyArray<{ value: IssueListSort; label: string | Msg }> = [
  { value: "updated", label: msg("Recently updated") },
  { value: "created", label: msg({ context: "sort order" })`Newest` },
];

const rowKey = (entry: EnvironmentIssueEntry) =>
  [entry.environmentId, entry.projectId, entry.host.toLowerCase(), entry.scope, entry.key].join(
    "\u0000",
  );

/** What a workflow is doing with this card now. Reads the live runs itself, so only it redraws. */
function KanbanCardActivity(props: { readonly entry: EnvironmentIssueEntry }) {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const runs = useAtomValue(serverEnvironment.workflowRunsByIssueLive(props.entry.environmentId));
  const node = runs.get(workflowIssueKey(props.entry));
  if (node === undefined) return null;
  const { label, tone } = workflowIssueActivity(node, m);
  const url = workflowIssueLink(node);
  return (
    <Pressable
      onPress={() => {
        if (url !== null) return void openUrl(url);
        navigation.push("WorkflowRun", {
          environmentId: props.entry.environmentId,
          runId: node.run.runId,
          title: node.run.workflow,
        });
      }}
      layout={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 }}
    >
      {tone === "working" ? <ActivityIndicator /> : null}
      <Text fontSize={11} color={workflowToneColor(theme, tone)} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** apps/mobile's IssueListRow: state, author and key, title, two labels and the comment count. */
function IssueRow(props: Rows["issue"]) {
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const splitRole = useSplitRole();
  const { entry } = props;
  const status = issueStatus(entry.state);
  const keyNamesScope = issueKeyIncludesScope(entry);
  const card = props.kanban ? kanbanCardPresentation(entry) : null;
  return (
    <ForgeListRow
      icon={status.icon}
      iconColor={status.tone === "muted" ? theme.iconMuted : toneColor(theme, status.tone)}
      author={entry.author}
      scope={keyNamesScope ? entry.displayKey : issueScopeLabel(entry)}
      {...(keyNamesScope
        ? {}
        : { number: card ? card.code + " · " + entry.state.name : entry.displayKey })}
      updatedAt={entry.updatedAt}
      title={card?.title ?? entry.title}
      labels={entry.labels}
      selected={props.selected}
      trailing={
        card || entry.commentCount > 0 ? (
          <View
            layout={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              flexShrink: 0,
              marginLeft: 6,
            }}
          >
            {card ? <KanbanCardActivity entry={entry} /> : null}
            <Icon name="bubble.left" size={12} color={theme.iconMuted} />
            <Text fontSize={11} color={theme.secondary}>
              {String(entry.commentCount)}
            </Text>
          </View>
        ) : undefined
      }
      onPress={() =>
        selectSplitDetail<DetailRoutes, "Issue">(navigation, splitRole, "Issue", {
          environmentId: entry.environmentId,
          projectId: entry.projectId,
          tracker: entry.tracker,
          host: entry.host,
          scope: entry.scope,
          issueKey: entry.key,
          title: entry.displayKey,
          url: entry.url,
        })
      }
    />
  );
}

const LoadMoreContext = createContext<(retry: boolean) => void>(() => {});

function MoreRow(props: Rows["more"]) {
  const loadMore = useContext(LoadMoreContext);
  return (
    <ForgeListMoreRow
      loading={props.loading}
      error={props.failure}
      onLoadMore={() => loadMore(false)}
      onRetry={() => loadMore(true)}
    />
  );
}

const renderers: ListRenderers<Rows> = {
  filters: ({ item }) => item.data.node,
  issue: ({ item }) => <IssueRow {...item.data} />,
  skeleton: ({ item }) => <ForgeListRowSkeleton index={item.data.index} />,
  notice: ({ item }) => <ForgeListNotice message={item.data.message} />,
  message: ({ item }) => (
    <ListMessage icon={item.data.icon} title={item.data.title} detail={item.data.detail} />
  ),
  more: ({ item }) => <MoreRow loading={item.data.loading} failure={item.data.failure} />,
};

/** What the list shows for the pages it holds: rows, notices, and the empty state. */
function issueListModel(input: {
  readonly held: ReadonlyMap<EnvironmentId, HeldIssuePage>;
  readonly list: MergedIssueList;
  readonly environments: ReadonlyArray<ForgeEnvironment>;
  readonly projects: Parameters<typeof groupIssues>[2];
  readonly project: IssueProjectFilter | null;
  readonly query: string;
  readonly sort: IssueListSort;
  /** The app was just opened, so a machine without a connection is probably connecting. */
  readonly returning: boolean;
  readonly resolve: MessageResolver;
}) {
  const { held, list, environments, project, query, sort, resolve: m } = input;
  const capable = environments.filter((environment) => environment.issues);
  const reachable = capable.filter((environment) => environment.connected);
  const scopedCapable =
    project === null
      ? capable
      : capable.filter((environment) => environment.environmentId === project.environmentId);
  const scopedReachable =
    project === null
      ? reachable
      : reachable.filter((environment) => environment.environmentId === project.environmentId);
  const moreFailure = [...held.values()].find((page) => page.moreFailure)?.moreFailure ?? null;
  const groups = groupIssues(held, query, input.projects, sort);
  const entries = groups.flatMap((group) => group.rows).sort(issueOrder(sort));
  const error = list.failure === null ? null : formatQueryError(list.failure, m);
  const notices = [
    // An environment that failed while another answered: its issues are missing from the rows.
    ...(entries.length > 0 && error ? [error] : []),
    ...groups.flatMap((group) => [
      ...(group.tracker.configured
        ? []
        : [
            `${group.tracker.host}: ${group.tracker.detail === null ? m(msg("This tracker cannot be read.")) : issueTrackerDetailText(group.tracker.detail, m)}`,
          ]),
      ...group.errors.map((error) => `${error.projectTitle}: ${error.message}`),
    ]),
  ];
  const emptyMessage = error
    ? {
        icon: "exclamationmark.triangle",
        title: m(msg("Couldn't load issues")),
        detail: error,
      }
    : scopedReachable.length > 0
      ? {
          icon: "git.issue",
          title: query ? m(msg("No results")) : m(msg("No matching issues")),
          detail: m(msg("Issues from your environments' projects appear here.")),
        }
      : scopedCapable.length > 0
        ? {
            icon: "wifi.slash",
            title: m(msg("Environment offline")),
            detail: m(msg("Reconnect to load issues.")),
          }
        : project !== null && reachable.length > 0
          ? {
              icon: "git.issue",
              title: query ? m(msg("No results")) : m(msg("No matching issues")),
              detail: m(msg("Issues from your environments' projects appear here.")),
            }
          : capable.length > 0
            ? {
                icon: "wifi.slash",
                title: m(msg("Environment offline")),
                detail: m(msg("Reconnect to load issues.")),
              }
            : environments.length > 0
              ? {
                  icon: "git.issue",
                  title: m(msg("Issues unavailable")),
                  detail: m(msg("Update the environment's Mind Code server to browse issues.")),
                }
              : {
                  icon: "git.issue",
                  title: m(msg("Connect an environment")),
                  detail: m(msg("Add an environment in Settings to browse its issues.")),
                };
  return {
    entries,
    notices,
    emptyMessage,
    loadingFirst:
      (list.awaitingFirstAnswer && list.answers.length === 0) ||
      (input.returning && scopedCapable.length > 0 && scopedReachable.length === 0),
    moreFailure,
    continuable: [...held.values()].some((page) => Object.keys(page.nextCursors).length > 0),
  };
}

const resolveOptions = <Value extends string>(
  options: ReadonlyArray<{ readonly value: Value; readonly label: string | Msg }>,
  m: MessageResolver,
) => options.map((option) => ({ value: option.value, label: m(option.label) }));

const label = <Value extends string>(
  options: ReadonlyArray<{ readonly value: Value; readonly label: string }>,
  value: Value,
) => options.find((option) => option.value === value)?.label ?? value;

function NewKanbanCard({
  project,
  columnId,
}: {
  project: KanbanProject;
  columnId: string | undefined;
}) {
  const m = useMessages();
  const theme = useTheme();
  const allowed = useAtomValue(issues.create.permissionAtom(project.target.environmentId));
  const [title, setTitle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!allowed) return null;
  const submit = async () => {
    if (!title?.trim() || title.trim().length > 240 || busy) return;
    setBusy(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      issues.create,
      kanbanNewCard(project, title, columnId),
      { reportFailure: false },
    );
    setBusy(false);
    const failure = commandError(result);
    setError(failure);
    if (!failure) {
      setTitle(null);
      refreshIssueLists(project.target.environmentId);
    }
  };
  return (
    <View layout={{ paddingHorizontal: 16, gap: 8 }}>
      {title !== null ? (
        <TextInput
          placeholder={m(msg("Title"))}
          defaultValue=""
          onTextChanged={(e) => setTitle(e.text)}
          layout={{ height: 44 }}
        />
      ) : null}
      {error ? (
        <Text color={theme.danger} numberOfLines={0}>
          {error}
        </Text>
      ) : null}
      <View layout={{ flexDirection: "row", gap: 12 }}>
        {title !== null ? (
          <Pressable
            onPress={() => {
              if (!busy) {
                setError(null);
                setTitle(null);
              }
            }}
            layout={{ height: 44, justifyContent: "center" }}
          >
            <Text color={theme.secondary}>{m(msg("Cancel"))}</Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => (title === null ? setTitle("") : void submit())}
          layout={{ height: 44, justifyContent: "center" }}
        >
          <Text fontWeight="semibold" color={theme.prominentAction}>
            {title === null ? m(msg("New card")) : m(msg("Create card"))}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function IssuesScreen() {
  const theme = useTheme();
  const m = useMessages();
  const insets = useSafeArea("left", "right");
  const listBottomPadding = useListBottomPadding(16);
  const environments = useAtomValue(forgeEnvironmentsAtom);
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const [state, setState] = useState<IssueListState>("open");
  const [involvement, setInvolvement] = useState<IssueInvolvement>("all");
  const [kanban, setKanban] = useState(false);
  const [board, setBoard] = useState("");
  const [stage, setStage] = useState<string | null>(null);
  const [issueProject, setProject] = useState<IssueProjectFilter | null>(null);
  const project = kanban ? null : issueProject;
  const [sort, setSort] = useState<IssueListSort>("updated");
  const [query, setQuery] = useState("");
  const [pulled, setPulled] = useState(false);

  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const [{ labels, assignee }, setFilters] = useAtom(issueListFiltersAtom);
  const input: IssueListInput = kanban
    ? kanbanListInput(query)
    : {
        state,
        involvement,
        limit: 50,
        ...(project === null ? {} : { projectId: project.projectId }),
        ...(query ? { query } : {}),
        ...(labels.length > 0 ? { labels } : {}),
        ...(assignee === null ? {} : { assignee: assignee.login }),
        ...(sort === "updated" ? {} : { sort }),
      };
  const capable = environments.filter((environment) => environment.issues);
  const targets = capable
    .filter(
      (environment) =>
        environment.connected &&
        (project === null || environment.environmentId === project.environmentId),
    )
    .map((environment) => ({ environmentId: environment.environmentId, input }));
  const list = useAtomValue(mergedIssueLists.atom(targets));
  useAtomSubscribe(
    serverEnvironment.workflowIssueRevisionAcross(
      JSON.stringify(kanban ? targets.map((target) => target.environmentId) : []),
    ),
    () => {
      if (list.awaitingFirstAnswer) return;
      for (const target of targets) refreshIssueLists(target.environmentId);
    },
  );
  const returning = useAtomValue(appReturningAtom);
  // The pull-to-refresh spinner follows the reads it started.
  if (pulled && !list.isPending) setPulled(false);

  const [pagesState, setPagesState] = useState<{
    readonly generation: number;
    readonly map: ReadonlyMap<EnvironmentId, HeldIssuePage>;
    readonly loadingMore: boolean;
  }>({ generation: 0, map: new Map(), loadingMore: false });
  const listKey = JSON.stringify(targets);
  // The label and assignee filters change on their picker screen; pages past the head go with them.
  const filtersKey = JSON.stringify([labels, assignee?.login ?? null]);
  const [pagesScope, setPagesScope] = useState({ filtersKey, listKey });
  if (pagesScope.filtersKey !== filtersKey || pagesScope.listKey !== listKey) {
    setPagesScope({ filtersKey, listKey });
    setPagesState((current) => ({
      generation: current.generation + 1,
      map: new Map(),
      loadingMore: false,
    }));
  }
  const activeListKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    activeListKey.current = listKey;
    return () => {
      activeListKey.current = null;
    };
  }, [listKey]);
  const held = useMemo(
    () => holdIssuePages(list.answers, pagesState.map, listKey),
    [list.answers, pagesState.map, listKey],
  );
  const continuable = [...held].filter(([, page]) => Object.keys(page.nextCursors).length > 0);

  const loadMore = (retry: boolean) => {
    if (pagesState.loadingMore || continuable.length === 0) return;
    // A failed page waits for Try again rather than re-firing on every Load more.
    if (!retry && [...held.values()].some((page) => page.moreFailure)) return;
    const requestListKey = listKey;
    const requestGeneration = pagesState.generation;
    setPagesState((current) =>
      current.generation === requestGeneration ? { ...current, loadingMore: true } : current,
    );
    void Promise.all(
      continuable.map(async ([environmentId, page]) => {
        const result = await runAtomCommand(
          appAtomRegistry,
          issues.listPage,
          { environmentId, input: { ...input, cursors: page.nextCursors } },
          { reportFailure: false },
        );
        const failure = commandError(result);
        return [
          environmentId,
          continueIssuePage(
            page,
            result._tag === "Success"
              ? result.value
              : { failure: failure ?? mNow(msg("The next page failed.")) },
          ),
        ] as const;
      }),
    ).then((loaded) => {
      if (activeListKey.current !== requestListKey) return;
      setPagesState((current) =>
        current.generation === requestGeneration
          ? {
              generation: current.generation,
              map: new Map([...held, ...loaded]),
              loadingMore: false,
            }
          : current,
      );
    });
  };

  const scopedProjects = useMemo(
    () =>
      project === null
        ? projects
        : projects.filter(
            (candidate) =>
              candidate.environmentId === project.environmentId &&
              candidate.id === project.projectId,
          ),
    [project, projects],
  );
  const model = useMemo(
    () =>
      issueListModel({
        held: kanban ? kanbanPages(held) : held,
        list,
        environments,
        projects: scopedProjects,
        project,
        query,
        sort,
        returning,
        resolve: m,
      }),
    [environments, held, list, m, project, query, returning, scopedProjects, sort, kanban],
  );

  const resetPages = () =>
    setPagesState((current) => ({
      generation: current.generation + 1,
      map: new Map(),
      loadingMore: false,
    }));
  const filterScopes = issueFilterScopes(held, scopedProjects);
  const projectChoices = issueProjectChoices(projects, {
    environmentLabels: new Map(
      environments.map((environment) => [environment.environmentId, environment.label]),
    ),
    servesIssues: (id) =>
      environments.find((environment) => environment.environmentId === id)?.issues === true,
    selected: project,
  });
  const selectedProject =
    project === null
      ? undefined
      : projectChoices.find(
          (candidate) =>
            candidate.environmentId === project.environmentId && candidate.id === project.projectId,
        );
  const states = resolveOptions(STATES, m);
  const involvements = resolveOptions(INVOLVEMENT, m);
  const sorts = resolveOptions(SORTS, m);
  const stateGroup = filterGroup(
    m(msg({ context: "issue state filter" })`State`),
    states,
    state,
    (value) => {
      setState(value);
      resetPages();
    },
  );
  const involvementGroup = filterGroup(
    m(msg("Involvement")),
    involvements,
    involvement,
    (value) => {
      setInvolvement(value);
      resetPages();
    },
  );
  const projectGroup = filterGroup(
    m(msg({ context: "filter menu" })`Project`),
    [
      { value: "", label: m(msg("All projects")) },
      ...projectChoices.map((candidate) => ({
        value: issueProjectChoiceKey(candidate.environmentId, candidate.id),
        label: candidate.title,
      })),
    ],
    project === null ? "" : issueProjectChoiceKey(project.environmentId, project.projectId),
    (value) => {
      if (value === "") {
        setProject(null);
      } else {
        const chosen = projectChoices.find(
          (candidate) => issueProjectChoiceKey(candidate.environmentId, candidate.id) === value,
        );
        setProject(chosen ? { environmentId: chosen.environmentId, projectId: chosen.id } : null);
      }
      resetPages();
    },
  );
  const sortGroup = filterGroup(
    m(msg({ context: "noun, sort order menu" })`Sort`),
    sorts,
    sort,
    (value) => {
      setSort(value);
      resetPages();
    },
  );
  // apps/mobile's issue filter row: saved views, state, involvement, project, labels, assignee, sort.
  const view = kanban ? kanbanMobileList(held, model.entries, board, stage, m) : null;
  const entries = view?.entries ?? model.entries;
  const boardGroup = filterGroup(
    m(msg("Project")),
    view?.choices.map((p) => ({ value: p.scope, label: p.name })) ?? [],
    board,
    (id) => {
      setBoard(id);
      setStage(null);
    },
  );
  const filtersNode = (
    <View>
      <ChipRow>
        <ButtonChip
          chip={{
            id: "kanban",
            label: MIND_KANBAN_NAME,
            active: kanban,
            onPress: () => {
              setKanban(!kanban);
              resetPages();
            },
          }}
        />
        {view ? (
          <>
            <FilterMenuChip
              label={view.current.name}
              active={!!view.current.scope}
              accessibilityTitle={m(msg("Project"))}
              items={boardGroup.items}
              onSelect={boardGroup.select}
            />
            {view.current.columns.map((column) => (
              <ButtonChip
                key={column.id}
                chip={{
                  id: column.id,
                  label: column.name + " · " + column.count,
                  active: column.id === stage,
                  onPress: () => setStage(column.id === stage ? null : column.id),
                }}
              />
            ))}
          </>
        ) : (
          <>
            <SavedViewsChip<IssueSavedViewScope>
              list="issue"
              matches={issueViewMatches}
              scope={{
                query,
                state,
                involvement,
                sort,
                labels,
                assignee,
                projectId: project?.projectId,
                projectEnvironmentId: project?.environmentId,
              }}
              suggestedName={involvement === "assigned" ? m(msg("Issues Assigned to Me")) : ""}
              onApply={(view) => {
                setState(view.state);
                setInvolvement(view.involvement);
                setProject(
                  view.projectId !== undefined && view.projectEnvironmentId !== undefined
                    ? { environmentId: view.projectEnvironmentId, projectId: view.projectId }
                    : null,
                );
                setSort(view.sort);
                setFilters({ labels: view.labels, assignee: view.assignee });
                // The native search field keeps its text; the list follows the view's query.
                setQuery(view.query.trim());
                resetPages();
              }}
            />
            <FilterMenuChip
              label={label(states, state)}
              active={state !== "open"}
              accessibilityTitle={m(msg("Filter by state"))}
              items={stateGroup.items}
              onSelect={stateGroup.select}
            />
            <FilterMenuChip
              label={label(involvements, involvement)}
              active={involvement !== "all"}
              accessibilityTitle={m(msg("Filter by involvement"))}
              items={involvementGroup.items}
              onSelect={involvementGroup.select}
            />
            <FilterMenuChip
              label={selectedProject?.title ?? m(msg({ context: "filter menu" })`Project`)}
              active={project !== null}
              accessibilityTitle={m(msg("Filter by project"))}
              items={projectGroup.items}
              onSelect={projectGroup.select}
            />
            <ButtonChip
              chip={{
                id: "labels",
                label:
                  labels.length === 0
                    ? m(msg("Labels"))
                    : labels.length === 1
                      ? labels[0]!
                      : m(msg`Labels ${{ count: labels.length }}`),
                active: labels.length > 0,
                onPress: () =>
                  navigation.push("IssueFilterSearch", { kind: "labels", scopes: filterScopes }),
              }}
            />
            <ButtonChip
              chip={{
                id: "assignee",
                label: assignee === null ? m(msg("Assignee")) : (assignee.name ?? assignee.login),
                active: assignee !== null,
                onPress: () =>
                  navigation.push("IssueFilterSearch", { kind: "assignee", scopes: filterScopes }),
              }}
            />
            <FilterMenuChip
              label={label(sorts, sort)}
              active={sort !== "updated"}
              accessibilityTitle={m(msg("Sort issues"))}
              items={sortGroup.items}
              onSelect={sortGroup.select}
            />
          </>
        )}
      </ChipRow>
      {view?.project ? (
        <NewKanbanCard
          key={view.project.scope}
          project={view.project}
          columnId={view.activeColumn?.id}
        />
      ) : null}
    </View>
  );

  const [rows] = useState(
    () =>
      new ListDataSource<Rows>({
        isContentEqualByType: {
          issue: (left, right) =>
            left.data.kanban === right.data.kanban &&
            left.data.selected === right.data.selected &&
            left.data.entry.url === right.data.entry.url &&
            left.data.entry.updatedAt === right.data.entry.updatedAt &&
            left.data.entry.state.name === right.data.entry.state.name &&
            left.data.entry.title === right.data.entry.title &&
            left.data.entry.commentCount === right.data.entry.commentCount &&
            left.data.entry.labels.length === right.data.entry.labels.length,
        },
      }),
  );

  const splitRole = useSplitRole();
  const route = useRoute();
  const selectedSplitDetail = useSelectedSplitDetail(
    route.name === "IssueList" ? "IssuesTab" : "PullRequests",
  );
  const selectedIssueKey =
    splitRole === "sidebar" &&
    selectedSplitDetail?.name === "Issue" &&
    typeof selectedSplitDetail.params.environmentId === "string" &&
    typeof selectedSplitDetail.params.scope === "string" &&
    typeof selectedSplitDetail.params.issueKey === "string"
      ? `${selectedSplitDetail.params.environmentId}:${selectedSplitDetail.params.scope}:${selectedSplitDetail.params.issueKey}`
      : null;

  // The native List owns its rows outside React.
  useEffect(() => {
    rows.replaceData([
      { type: "filters" as const, key: "filters", data: { node: filtersNode } },
      ...model.notices.map((message) => ({
        type: "notice" as const,
        key: `notice:${message}`,
        data: { message },
      })),
      ...(entries.length > 0
        ? entries.map((entry) => ({
            type: "issue" as const,
            key: rowKey(entry),
            data: {
              entry,
              kanban,
              selected: selectedIssueKey === `${entry.environmentId}:${entry.scope}:${entry.key}`,
            },
          }))
        : model.loadingFirst
          ? FORGE_LIST_SKELETON_ROWS
          : [{ type: "message" as const, key: "message", data: model.emptyMessage }]),
      ...(model.continuable && model.entries.length > 0
        ? [
            {
              type: "more" as const,
              // Each page mounts a new footer, so one still in view asks for the next.
              key: `more:${model.entries.length}:${model.moreFailure === null ? "" : "error"}`,
              data: { loading: pagesState.loadingMore, failure: model.moreFailure },
            },
          ]
        : []),
    ]);
  });

  const refresh = () => {
    if (pulled || targets.length === 0) return;
    setPulled(true);
    resetPages();
    mergedIssueLists.refresh(appAtomRegistry, targets, "manual");
  };

  const forgeTitle = useForgeListTitle("issues");
  const splitExpanded = useIsSplitExpanded();
  const inSidebar = splitRole === "sidebar" && splitExpanded;
  return (
    <LoadMoreContext.Provider value={loadMore}>
      <View layout={{ flex: 1 }} style={{ background: inSidebar ? theme.drawer : theme.screen }}>
        <NavigationBar
          title={forgeTitle}
          railCompose
          search={{
            debounceMs: 300,
            placeholder: m(msg("Search issues")),
            onChange: (text) => {
              setQuery(text.trim());
              resetPages();
            },
          }}
        />
        <List
          dataSource={rows}
          renderers={renderers}
          estimatedItemSize={86}
          contentPadding={{
            left: insets.left,
            right: insets.right,
            top: 0,
            bottom: listBottomPadding,
          }}
          refreshControl={{ refreshing: pulled, onRefresh: refresh }}
          layout={{ flex: 1 }}
        />
      </View>
    </LoadMoreContext.Provider>
  );
}
