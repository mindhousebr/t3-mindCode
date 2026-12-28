import type { VcsStatusResult } from "@t3tools/contracts/git";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, Var } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, GitBranchIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import type { getSourceControlPresentation } from "~/sourceControlPresentation";
import { StartTruncatedPath } from "./StartTruncatedPath";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Group, GroupSeparator } from "./ui/group";
import { Menu, MenuPopup, MenuTrigger } from "./ui/menu";
import { RefreshIcon } from "./ui/refresh-icon";
import { ScrollArea } from "./ui/scroll-area";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { Spinner } from "./ui/spinner";

type ChangedFile = VcsStatusResult["workingTree"]["files"][number];

/** The Git tab's body; `GitActionsControl` owns the state and runs the actions. */
export function GitCommitPanel(props: {
  readonly status: VcsStatusResult | null;
  readonly statusError: string | null;
  readonly threadRef: ScopedThreadRef | null;
  readonly SourceControlIcon: ReturnType<typeof getSourceControlPresentation>["Icon"];
  readonly onRefresh: () => void;
  /** Progress, the last result, or the next step for a clean checkout. */
  readonly actionRow: ReactNode;
  readonly messageField: ReactNode;
  readonly commitDisabled: boolean;
  readonly onCommit: () => void;
  readonly commitMenu: ReactNode;
  readonly files: ReadonlyArray<ChangedFile>;
  readonly filesLoading: boolean;
  readonly filesError: string | null;
  readonly onRetryFiles: () => void;
  readonly excludedFiles: ReadonlySet<string>;
  readonly onToggleFile: (path: string) => void;
  readonly onToggleAllFiles: () => void;
  readonly onOpenFileDiff: (path: string) => void;
}) {
  const gt = useGT();
  const formatCount = new Intl.NumberFormat(useFormattingLocale()).format;
  const openPrLink = useOpenPrLink(props.threadRef ?? undefined);
  const { status, files, excludedFiles, SourceControlIcon } = props;
  const pullRequest = status?.pr ?? null;
  const isRepo = status?.isRepo ?? true;
  const hasChanges = status?.hasWorkingTreeChanges === true;
  const includedCount = files.filter((file) => !excludedFiles.has(file.path)).length;
  const allIncluded = includedCount === files.length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {isRepo ? (
        <div className="flex shrink-0 items-center gap-2 border-border/70 border-b py-1.5 ps-3 pe-1.5 text-xs">
          <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          {status ? (
            <span dir="ltr" className="min-w-0 truncate font-medium">
              {status.refName ?? gt`(detached HEAD)`}
            </span>
          ) : null}
          {status?.isDefaultRef ? (
            <Badge variant="outline" size="sm">
              <T>Default branch</T>
            </Badge>
          ) : null}
          <span className="ms-auto flex shrink-0 items-center gap-1.5 text-muted-foreground tabular-nums">
            {status && status.aheadCount > 0 ? (
              <SharedTooltipTrigger
                render={<span className="flex items-center" />}
                label={gt`Commits to push`}
              >
                <ArrowUpIcon className="size-3" aria-hidden />
                <span className="sr-only">
                  <T>Commits to push</T>
                </span>
                {formatCount(status.aheadCount)}
              </SharedTooltipTrigger>
            ) : null}
            {status && status.behindCount > 0 ? (
              <SharedTooltipTrigger
                render={<span className="flex items-center" />}
                label={gt`Commits to pull`}
              >
                <ArrowDownIcon className="size-3" aria-hidden />
                <span className="sr-only">
                  <T>Commits to pull</T>
                </span>
                {formatCount(status.behindCount)}
              </SharedTooltipTrigger>
            ) : null}
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Refresh Git status`}
                  onClick={props.onRefresh}
                />
              }
              label={gt`Refresh Git status`}
            >
              <RefreshIcon />
            </SharedTooltipTrigger>
          </span>
        </div>
      ) : null}

      <div className="flex shrink-0 flex-col gap-3 p-3 empty:hidden">
        {props.statusError ? (
          <p role="alert" className="text-destructive text-xs wrap-anywhere">
            {props.statusError}
          </p>
        ) : null}
        {hasChanges ? (
          <>
            {props.messageField}
            <Group className="w-full">
              <Button
                size="sm"
                className="flex-1"
                disabled={props.commitDisabled}
                onClick={props.onCommit}
              >
                {allIncluded ? (
                  <T context="verb">Commit</T>
                ) : (
                  <T>
                    Commit selected (<Var>{formatCount(includedCount)}</Var>)
                  </T>
                )}
              </Button>
              <GroupSeparator />
              <Menu>
                <MenuTrigger
                  render={<Button size="icon-sm" aria-label={gt`More commit options`} />}
                  disabled={props.commitDisabled}
                >
                  <ChevronDownIcon aria-hidden />
                </MenuTrigger>
                <MenuPopup align="end">{props.commitMenu}</MenuPopup>
              </Menu>
            </Group>
          </>
        ) : null}
        {props.actionRow}
        {pullRequest ? (
          <div className="flex items-center gap-2 text-xs">
            <SourceControlIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate" dir="auto">
              <span className="text-muted-foreground">#{pullRequest.number}</span>{" "}
              {pullRequest.title}
            </span>
            <Button
              size="xs"
              variant="outline"
              onClick={(event) => openPrLink(event, pullRequest.url)}
            >
              {pullRequest.state === "open" ? (
                <T context="button, opens the pull request to review and approve it">Review</T>
              ) : (
                <T context="verb">Open</T>
              )}
            </Button>
          </div>
        ) : null}
      </div>

      {hasChanges ? (
        <>
          <div className="flex shrink-0 items-center gap-2 border-border/70 border-t px-3 py-1.5 text-muted-foreground text-xs">
            <Checkbox
              aria-label={gt`Include all files`}
              checked={allIncluded && files.length > 0}
              indeterminate={!allIncluded && includedCount > 0}
              disabled={files.length === 0}
              onCheckedChange={props.onToggleAllFiles}
            />
            <span className="font-medium">
              <T>Changed files</T>
            </span>
            {files.length > 0 ? (
              <span className="ms-auto tabular-nums">
                {allIncluded
                  ? formatCount(files.length)
                  : `${formatCount(includedCount)}/${formatCount(files.length)}`}
              </span>
            ) : null}
          </div>
          <div className="min-h-0 flex-1">
            {props.filesLoading ? (
              <div className="flex px-3 py-2">
                <Spinner size="sm" />
              </div>
            ) : props.filesError !== null ? (
              <div role="alert" className="flex items-center gap-2 px-3 py-2 text-xs">
                <span className="min-w-0 flex-1 text-destructive wrap-anywhere">
                  {props.filesError}
                </span>
                <Button variant="outline" size="xs" onClick={props.onRetryFiles}>
                  <T>Retry</T>
                </Button>
              </div>
            ) : (
              <ScrollArea>
                <ul className="pb-2">
                  {files.map((file) => {
                    const excluded = excludedFiles.has(file.path);
                    return (
                      <li
                        key={file.path}
                        className="flex items-center gap-2 px-3 text-xs [contain-intrinsic-size:auto_1.75rem] [content-visibility:auto] hover:bg-accent/50"
                      >
                        <Checkbox
                          aria-label={gt`Include ${{ path: file.path }}`}
                          checked={!excluded}
                          onCheckedChange={() => props.onToggleFile(file.path)}
                        />
                        <button
                          type="button"
                          className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-sm text-left font-mono outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                          aria-label={gt`Show changes in ${{ path: file.path }}`}
                          aria-description={gt`${{ additions: file.insertions }} additions, ${{ deletions: file.deletions }} deletions`}
                          onClick={() => props.onOpenFileDiff(file.path)}
                        >
                          <StartTruncatedPath
                            path={file.path}
                            className={excluded ? "flex-1 text-muted-foreground" : "flex-1"}
                          />
                          {/* Status counts no lines for untracked or binary files. */}
                          {file.insertions > 0 || file.deletions > 0 ? (
                            <span className="flex shrink-0 gap-1.5 tabular-nums">
                              <span className="text-diff-addition-foreground">
                                +{formatCount(file.insertions)}
                              </span>
                              <span className="text-diff-deletion-foreground">
                                -{formatCount(file.deletions)}
                              </span>
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </ScrollArea>
            )}
          </div>
        </>
      ) : status && isRepo ? (
        <p className="px-3 py-6 text-center text-muted-foreground text-xs">
          <T>No uncommitted changes.</T>
        </p>
      ) : null}
    </div>
  );
}
