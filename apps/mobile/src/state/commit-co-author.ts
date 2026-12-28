import { resolveCommitCoAuthor } from "@t3tools/client-runtime/state/vcs";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom } from "./preferences";
import { serverEnvironment } from "./server";

/** The agent to credit on the thread's next commit, or undefined while the switch is off. */
export function readCommitCoAuthor(thread: {
  readonly environmentId: EnvironmentId;
  readonly modelSelection: ModelSelection;
}): string | undefined {
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferences) || preferences.value.commitCoAuthor !== true) {
    return undefined;
  }
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(thread.environmentId));
  return resolveCommitCoAuthor(config, thread.modelSelection) ?? undefined;
}
