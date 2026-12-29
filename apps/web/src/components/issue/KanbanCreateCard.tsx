import { useAtomValue } from "@effect/atom-react";
import { kanbanNewCard, type KanbanProject } from "@t3tools/client-runtime/issue-list";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";

export function KanbanCreateCard({
  projects,
  initial,
  initialColumn,
  onClose,
}: {
  projects: readonly KanbanProject[];
  initial: KanbanProject;
  initialColumn?: string | undefined;
  onClose: () => void;
}) {
  const gt = useGT();
  const [scope, setScope] = useState(initial.scope);
  const [column, setColumn] = useState(initialColumn);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const project = projects.find((p) => p.scope === scope);
  const { environmentId } = (project ?? initial).target;
  const allowed = useAtomValue(issueEnvironment.create.permissionAtom(environmentId));
  const create = useAtomCommand(issueEnvironment.create, { reportFailure: false });
  const destination =
    project?.columns.find((c) => c.id === column) ??
    project?.columns.find((c) => c.stage === "todo") ??
    project?.columns[0];
  const disabled =
    saving || !allowed || !project || !title.trim() || (project.ordered && !destination);
  const submit = async () => {
    if (disabled) return;
    setSaving(true);
    setError(null);
    const result = await create(kanbanNewCard(project, title, destination?.id, body));
    setSaving(false);
    if (result._tag === "Failure") {
      setError(readableFailure(squashAtomCommandFailure(result), gt`The tracker refused it.`));
      return;
    }
    refreshIssueLists(environmentId);
    toastManager.add({ type: "success", title: gt`Card created`, description: title.trim() });
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            <T>New card</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            id="create-kanban-card"
            className="grid gap-4 text-sm"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <label className="grid gap-1.5">
              <T>Title</T>
              <Input
                required
                maxLength={240}
                disabled={saving}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="grid gap-1.5">
              <T>Project</T>
              <select
                className="h-9 w-full rounded-lg border bg-background px-2"
                disabled={saving}
                value={scope}
                onChange={(e) => {
                  setScope(e.target.value);
                  setColumn(undefined);
                  setError(null);
                }}
              >
                {projects.map((p) => (
                  <option key={p.scope} value={p.scope}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {project?.ordered ? (
              <label className="grid gap-1.5">
                <T>Stage</T>
                <select
                  className="h-9 w-full rounded-lg border bg-background px-2"
                  disabled={saving}
                  value={destination?.id}
                  onChange={(e) => setColumn(e.target.value)}
                >
                  {project.columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="grid gap-1.5">
              <T>Description</T>
              <Textarea
                rows={4}
                maxLength={30000}
                disabled={saving}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </label>
            {!allowed ? (
              <p role="alert">
                <T>Writing to this tracker needs the source-control write scope.</T>
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form="create-kanban-card" disabled={disabled}>
            <T>Create card</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
