import { commitCoAuthorName } from "@t3tools/client-runtime/state/vcs";
import { T, useGT, Var } from "gt-react";
import { BotIcon } from "lucide-react";

import { useClientSettings, updateClientSettings } from "~/hooks/useSettings";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { Spinner } from "./ui/spinner";
import { Textarea } from "./ui/textarea";

export function CommitMessageField(props: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled: boolean;
  /** Absent on a server that cannot write a message ahead of the commit. */
  readonly onGenerate: (() => void) | undefined;
  readonly generating: boolean;
  /** False with nothing selected to describe. */
  readonly canGenerate: boolean;
  /** `Name <email>` of the agent this commit can credit. */
  readonly coAuthor: string | null;
}) {
  const gt = useGT();
  const creditsCoAuthor = useClientSettings((settings) => settings.commitCoAuthor);
  return (
    <div className="space-y-2">
      <Textarea
        aria-label={gt`Commit message (optional)`}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        placeholder={gt`Leave empty to auto-generate`}
        disabled={props.disabled}
        size="sm"
      />
      <div className="flex items-center justify-between gap-2 empty:hidden">
        {props.coAuthor !== null ? (
          <label className="flex min-w-0 cursor-pointer items-center gap-2 text-muted-foreground text-xs">
            <Checkbox
              checked={creditsCoAuthor}
              disabled={props.disabled}
              onCheckedChange={(checked) => {
                void updateClientSettings({ commitCoAuthor: checked });
              }}
            />
            <span>
              <T>
                Add <Var>{commitCoAuthorName(props.coAuthor)}</Var> as co-author
              </T>
            </span>
          </label>
        ) : null}
        {props.onGenerate ? (
          <span className="ms-auto flex">
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Generate commit message`}
                  aria-busy={props.generating}
                  disabled={props.disabled || props.generating || !props.canGenerate}
                  onClick={props.onGenerate}
                />
              }
              label={gt`Generate commit message`}
            >
              {props.generating ? <Spinner size="sm" aria-hidden /> : <BotIcon aria-hidden />}
            </SharedTooltipTrigger>
          </span>
        ) : null}
      </div>
    </div>
  );
}
