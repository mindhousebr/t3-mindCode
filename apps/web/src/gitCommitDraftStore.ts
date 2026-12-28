import { create } from "zustand";

interface GitCommitDraft {
  readonly message: string;
  readonly excludedFiles: ReadonlySet<string>;
  /** The branch the files were excluded on. */
  readonly selectionBranch: string | null;
}

const EMPTY_DRAFT: GitCommitDraft = {
  message: "",
  excludedFiles: new Set(),
  selectionBranch: null,
};

interface GitCommitDraftStoreState {
  readonly byCheckoutKey: Readonly<Record<string, GitCommitDraft>>;
  readonly update: (checkoutKey: string, patch: Partial<GitCommitDraft>) => void;
}

/** The Git tab's unsent commit per checkout; the tab unmounts whenever another tab is selected. */
export const useGitCommitDraftStore = create<GitCommitDraftStoreState>()((set) => ({
  byCheckoutKey: {},
  update: (checkoutKey, patch) =>
    set((state) => ({
      byCheckoutKey: {
        ...state.byCheckoutKey,
        [checkoutKey]: { ...(state.byCheckoutKey[checkoutKey] ?? EMPTY_DRAFT), ...patch },
      },
    })),
}));

export function readGitCommitDraft(checkoutKey: string): GitCommitDraft {
  return useGitCommitDraftStore.getState().byCheckoutKey[checkoutKey] ?? EMPTY_DRAFT;
}
