import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import type { DraftId } from "~/composerDraftStore";
import { useDiffPanelStore } from "~/diffPanelStore";
import { useRightPanelStore } from "~/rightPanelStore";
import ThreadGitActionsControl from "./GitActionsControl";

/** The right panel's Git tab: commit, push, and open the pull request of the thread's folder. */
export default function GitPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly gitCwd: string | null;
  readonly name: string;
  readonly draftId?: DraftId;
  readonly visible: boolean;
}) {
  const { threadRef } = props;
  return (
    <ThreadGitActionsControl
      gitCwd={props.gitCwd}
      name={props.name}
      activeThreadRef={threadRef}
      {...(props.draftId ? { draftId: props.draftId } : {})}
      showChanges={false}
      panel={{
        visible: props.visible,
        onOpenFileDiff: (path) => {
          useDiffPanelStore.getState().selectUnstagedFile(threadRef, path);
          useRightPanelStore.getState().open(threadRef, "diff");
        },
      }}
    />
  );
}
