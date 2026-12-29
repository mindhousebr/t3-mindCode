import { createFileRoute } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import { Plural, T, Var, useGT, useMessages } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { mindProfileChange } from "@t3tools/client-runtime/mindBrain";
import { CommandId, ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../state/server";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { threadEnvironment } from "../state/threads";
import { useQuietThreadShell } from "../state/entities";

import WorkflowThreadPane from "../components/workflows/WorkflowThreadPane";
import { MindFlowcharts } from "../components/MindFlowcharts";
import { cn, newThreadId, randomUUID } from "../lib/utils";

import { FolderIcon, GitBranchIcon, ChevronRightIcon, MessagesSquareIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  BrainCircuitIcon,
  DatabaseIcon,
  LockKeyholeIcon,
  ScanSearchIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  BookOpenIcon,
  FileCode2Icon,
} from "lucide-react";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  AuthFilesystemWriteScope,
} from "@t3tools/contracts/auth";
import {
  baseline,
  mindDiagnosisPrefix,
  practices,
  type Practice,
  type MindSnapshot,
  type MindEntry,
} from "@t3tools/contracts/mindBrain";
import { selectFacts } from "@t3tools/shared/mindBrain";
import { selectKnowledge } from "@t3tools/shared/mindKnowledge";
import { isElectron } from "../env";
import {
  MindApprovedKnowledge,
  MindEnvironmentPreferences,
  MindReview,
  MindTopic,
  type SaveMind,
} from "../components/MindKnowledge";
import { useSettingsProjectGroups } from "../components/settings/useSettingsProjectGroups";
import type { SidebarProjectGroupMember } from "../sidebarProjectGrouping";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { SidebarInset, SidebarTrigger } from "../components/ui/sidebar";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Textarea } from "../components/ui/textarea";
import { filesystemEnvironment, useFilesystemReadAccess } from "../state/filesystem";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { useEnvironmentScope } from "../state/session";
import { textDirection } from "../textDirection";
import "./memory.css";

export const Route = createFileRoute("/_chat/memory")({ component: MemoryPage });

function MemoryPage() {
  const gt = useGT();
  const groups = useSettingsProjectGroups();
  const options = groups.flatMap((group) =>
    group.memberProjects
      .filter((m) => !m.isScratch && !group.archived)
      .map((member) => ({ member, title: group.displayName })),
  );
  const [key, pick] = useState(() => sessionStorage.getItem("mind.project") ?? "");
  const selected =
    options.find((o) => o.member.physicalProjectKey === key) ?? (!key ? options[0] : undefined);
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <SidebarTrigger />
        <BrainCircuitIcon className="size-4" />
        <span className="text-sm font-medium">
          <T>Memory</T>
        </span>
      </WorkspacePageHeader>
      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-auto">
        <div className="@container mx-auto max-w-[2100px] p-3.5 md:p-5 text-sm text-foreground [&_h2]:mb-1.5 [&_h2]:flex [&_h2]:items-center [&_h2]:gap-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2>svg]:size-4 [&_h2>svg]:shrink-0 [&_h2>svg]:text-success-foreground [&_p]:text-sm [&_p]:wrap-anywhere [&_p]:text-muted-foreground">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">
                <T>Mind Brain</T>
              </h1>
              <p>
                <T>Review the knowledge your agent can use in this project.</T>
              </p>
            </div>
            <div className="w-80 max-w-full space-y-1">
              <span className="block text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
                <T>Active project</T>
              </span>
              <Select
                value={selected?.member.physicalProjectKey ?? null}
                onValueChange={(value) => {
                  if (!value) return;
                  pick(value);
                  sessionStorage.setItem("mind.project", value);
                }}
              >
                <SelectTrigger aria-label={gt`Active project`}>
                  <SelectValue placeholder={gt`Select a project`}>
                    {selected && (
                      <span dir="auto">
                        {selected.title} · {selected.member.environmentLabel ?? gt`Local`}
                      </span>
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {options.map(({ member, title }) => (
                    <SelectItem key={member.physicalProjectKey} value={member.physicalProjectKey}>
                      <span className="min-w-0">
                        <span className="block truncate" dir="auto">
                          {title} · {member.environmentLabel ?? gt`Local`}
                        </span>
                        <span
                          className="block truncate font-mono text-xs text-muted-foreground"
                          dir="ltr"
                        >
                          {member.workspaceRoot}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
          {selected ? (
            <Checkout
              key={selected.member.physicalProjectKey}
              member={selected.member}
              title={selected.title}
            />
          ) : (
            <div className="min-w-0 rounded-2xl border border-border bg-card/35 p-4">
              <h2>
                <T>Choose a project</T>
              </h2>
              <p>
                <T>Add a project folder from the sidebar to start a local diagnosis.</T>
              </p>
            </div>
          )}
        </div>
      </div>
    </SidebarInset>
  );
}
function FolderLevel({
  member,
  segments,
}: {
  member: SidebarProjectGroupMember;
  segments: readonly string[];
}) {
  const query = useEnvironmentQuery(
    filesystemEnvironment.mindTree({
      environmentId: member.environmentId,
      input: { projectId: member.id, segments },
    }),
  );
  const [expanded, toggle] = useState<readonly string[]>([]);
  if (query.error)
    return (
      <div className="space-y-2">
        <p>
          <T>Folder unavailable.</T>
        </p>
        <Button size="xs" variant="outline" onClick={query.refresh}>
          <T>Try again</T>
        </Button>
      </div>
    );
  if (!query.data)
    return (
      <p>
        <T>Loading…</T>
      </p>
    );
  return (
    <ul>
      {query.data.folders.map((folder) => {
        const open = expanded.includes(folder.name);
        return (
          <li key={folder.name}>
            <button
              type="button"
              disabled={segments.length >= 24}
              aria-expanded={open}
              onClick={() =>
                toggle((prev) =>
                  open ? prev.filter((x) => x !== folder.name) : [...prev, folder.name],
                )
              }
            >
              <ChevronRightIcon className={open ? "rotate-90" : ""} />
              <FolderIcon />
              <span className="min-w-0 truncate" dir="ltr">
                {folder.name}
              </span>
              {folder.repository && (
                <span className="ms-auto flex shrink-0 items-center gap-0.5 text-2xs text-muted-foreground">
                  <GitBranchIcon />
                  <T>Git</T>
                </span>
              )}
            </button>
            {open && <FolderLevel member={member} segments={[...segments, folder.name]} />}
          </li>
        );
      })}
      {!query.data.folders.length && (
        <li>
          <p>
            <T>No visible subfolders</T>
          </p>
        </li>
      )}
      {query.data.truncated && (
        <li>
          <p>
            <T>Showing the first 150 folders.</T>
          </p>
        </li>
      )}
    </ul>
  );
}

function Checkout({ member, title }: { member: SidebarProjectGroupMember; title: string }) {
  const gt = useGT();
  const resolve = useMessages();
  const sessionKey = "mind.analyst." + member.physicalProjectKey;
  const [conversation, setConversation] = useState(
    () => sessionStorage.getItem(sessionKey) ?? localStorage.getItem(sessionKey),
  );
  const [opening, begin] = useState(false);
  const start = useAtomCommand(threadEnvironment.startAnalyst, { reportFailure: false });
  const ref = conversation
    ? scopeThreadRef(member.environmentId, ThreadId.make(conversation))
    : null;
  const shell = useQuietThreadShell(ref);
  const showChat =
    ref &&
    shell &&
    shell.latestRun &&
    shell.projectId === member.id &&
    !shell.deletedAt &&
    !shell.worktreePath;
  const [treeVersion, refreshTree] = useState(0);
  const environmentId = member.environmentId;
  const access = useFilesystemReadAccess(environmentId);
  const canReadThreads = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canRead = access.canReadFiles && canReadThreads;
  const canEditSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canWriteFiles = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const canWriteMemory = useAtomValue(
    filesystemEnvironment.mindWrite.permissionAtom(environmentId),
  );
  const canStartAnalyst = useAtomValue(
    threadEnvironment.startAnalyst.permissionAtom(environmentId),
  );
  const editable = canRead && canEditSettings && canWriteFiles && canWriteMemory;
  const query = useEnvironmentQuery(
    canRead
      ? filesystemEnvironment.mindRead({ environmentId, input: { projectId: member.id } })
      : null,
  );
  const write = useAtomCommand(filesystemEnvironment.mindWrite, { reportFailure: false });
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const data = query.data;
  const staleLegacy =
    data && data.learning === undefined && data.profile.fingerprint !== data.fingerprint;
  const active = data?.profile.enabled && !staleLegacy;
  const writable = editable && !query.isPending && !query.error;
  const analystBusy =
    opening ||
    busy ||
    !canRead ||
    query.isPending ||
    !!query.error ||
    !canStartAnalyst ||
    !data ||
    !!data.suggestion ||
    !!(
      showChat &&
      shell.latestRun &&
      ["starting", "preparing", "queued", "waiting", "running"].includes(shell.latestRun.status)
    );
  const diagnoseInChat = async (flowOnly = false) => {
    if (analystBusy) return;
    const prompt = [
      mindDiagnosisPrefix + ", somente leitura.",
      flowOnly
        ? "Foco solicitado: Fluxograma"
        : "Analise a arquitetura, os padrões de interface, regras de negócio, segurança, documentação, reaproveitamento e testes.",
      "Trabalhe somente nesta pasta. Não altere código, não execute scripts, não leia credenciais, dados pessoais, exportações ou outros projetos.",
      "Em cada diagnóstico ou revisão, priorize o código atual da pasta de trabalho para descrever o comportamento implementado. Releia o fluxo em uso, desde a entrada até o resultado. Verifique condições, exceções e alternativas. Distinga o que é apenas permitido ou legado do que realmente acontece no fluxo padrão.",
      "Compare a implementação com os testes, comentários, memória anterior, AGENTS.md, CLAUDE.md, README e especificações disponíveis. Para cada divergência, cite os dois lados e separe o comportamento implementado da regra documentada. A diferença por si só não confirma uma mudança de regra nem um erro.",
      "Cite caminhos relativos e linhas junto a cada achado. Separe fatos de hipóteses, identifique o que não pôde verificar e diferencie testes lidos de testes executados. Não inclua segredos nem dados pessoais.",
      "Se a intenção da regra continuar incerta e afetar a decisão, apresente a divergência, faça uma pergunta objetiva ao usuário e aguarde a resposta antes de fechar a ficha. Nunca atribua uma confirmação ao usuário sem resposta explícita.",
      "Entregue no final um bloco [FICHA_MIND] até [/FICHA_MIND]. Cada seção terá até 1000 caracteres de texto, além dos diagramas. Estas regras também valem nas próximas análises desta conversa. Em revisões focadas, use só os títulos afetados.",
      flowOnly
        ? "Entregue exclusivamente ## Fluxograma. Preserve os demais assuntos. Responda só pelo chat, sem chamar t3_mind_propose."
        : "Use títulos Markdown ## Arquitetura, ## Fluxograma, ## Interface, ## Negócio, ## Segurança, ## Reaproveitamento, ## Testes e ## Documentação.",
      "Em ## Fluxograma, gere dois blocos de código separados, cada um aberto com ```mermaid e fechado com ``` em linha própria. Até 3000 caracteres por diagrama. Use rótulos curtos em português, identificadores simples, sem links, HTML, estilos, configurações, dados pessoais ou segredos. Cite no texto fora dos blocos os arquivos e linhas de cada fluxo.",
      "Primeiro, flowchart TD com as fronteiras da aplicação, módulos principais e suas dependências reais. Use setas rotuladas e mostre armazenamento, filas e integrações quando existirem. Depois, sequenceDiagram acompanhando uma requisição real da API, método e rota, da origem à resposta, incluindo autorização, validação, serviço, persistência e uma alternativa de erro quando comprovados. Identifique efeitos assíncronos. Se não houver API, trace uma operação central. Omita o diagrama sem evidência suficiente e explique a lacuna.",
      ...(flowOnly
        ? []
        : [
            "Se disponível, use t3_mind_propose com o conteúdo completo do bloco, incluindo os dois blocos Mermaid, sem os marcadores da ficha.",
          ]),
      "A ficha é privada e fica pendente de aprovação. Não altere configurações nem compartilhe informações.",
      ...(data?.facts.length
        ? ["Pontos de partida: " + data.facts.map((f) => f.source).join(", ")]
        : []),
    ].join("\n");
    sessionStorage.setItem("mind.project", member.physicalProjectKey);
    const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
    const model =
      config &&
      (resolveProjectSettings(config.settings, member.id).settings.defaultModelSelection ??
        resolveProjectDefaultProviderModelSelection(config.providers, config.settings, member.id));
    if (model) {
      begin(true);
      try {
        const result = await start({
          environmentId,
          input: {
            projectId: member.id,
            threadId: newThreadId(),
            commandId: CommandId.make(randomUUID()),
            title: "Mind Brain · " + title,
            modelSelection: model,
            creationSource: "web",
            workspaceStrategy: { type: "root" },
            initialMessage: { text: prompt, attachments: [] },
            interactionMode: "default",
            runtimeMode: "approval-required",
          },
        });
        if (result._tag === "Failure") {
          setStatus(gt`The analyst could not start. Check the connection and the project model.`);
          return;
        }
        const id = result.value.threadId;
        sessionStorage.setItem(sessionKey, id);
        localStorage.setItem(sessionKey, id);
        setConversation(id);

        setStatus("");
      } catch {
        setStatus(gt`The chat could not start. Check your connection.`);
      } finally {
        begin(false);
      }
      return;
    }
    setStatus(gt`Choose an available model in project settings.`);
  };
  const handled = useRef("");
  const completed =
    showChat && shell.latestRun?.status === "completed" ? shell.latestRun.runId : null;
  const captureDiagnosis = useEffectEvent(() => {
    if (!completed || !ref || !data || !writable || inFlight.current) return;
    const key = sessionKey + ".captured";
    if (handled.current === completed || sessionStorage.getItem(key) === completed) return;
    handled.current = completed;
    if (data.suggestion) {
      sessionStorage.setItem(key, completed);
      return;
    }
    inFlight.current = true;
    void write({
      environmentId,
      input: {
        projectId: member.id,
        revision: data.revision,
        change: { type: "capture", threadId: ref.threadId, runId: completed },
      },
    }).then((result) => {
      inFlight.current = false;
      if (result._tag === "Failure") {
        sessionStorage.removeItem(key);
        setStatus(gt`The diagnosis could not be retrieved. Refresh memory to try again.`);
        return;
      }
      sessionStorage.setItem(key, completed);
      if (result.value.suggestion) {
        setStatus(gt`Review the analyst diagnosis and its references before approving.`);
        query.refresh();
      }
    });
  });
  const revision = data?.revision;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- captures a completed analyst run into project memory
  useEffect(() => {
    if (completed && revision && writable && !busy) captureDiagnosis();
  }, [completed, revision, writable, busy]);
  const save: SaveMind = async (change) => {
    if (!data || inFlight.current || !writable) return false;
    inFlight.current = true;
    setBusy(true);
    setStatus(gt`Saving memory…`);
    const result = await write({
      environmentId,
      input: { projectId: member.id, revision: data.revision, change },
    });
    inFlight.current = false;
    if (result._tag === "Failure") {
      setStatus(formatEnvironmentQueryError(result.cause, resolve));
      query.refresh();
      setBusy(false);
      return false;
    }
    setStatus(gt`Memory updated.`);
    query.refresh();
    setBusy(false);
    return true;
  };
  return (
    <div className="grid items-start gap-3.5 @min-[665px]:grid-cols-[minmax(295px,0.95fr)_minmax(330px,1.2fr)] @min-[925px]:grid-cols-[minmax(295px,1fr)_minmax(390px,1.3fr)_minmax(190px,0.6fr)]">
      <section
        className={cn(
          "min-w-0 rounded-2xl border border-border bg-card/35 p-4 flex flex-col overflow-hidden @min-[665px]:sticky @min-[665px]:top-3 @min-[665px]:row-span-2 @min-[925px]:row-span-1",
          showChat
            ? "h-[32rem] @min-[665px]:h-[calc(100dvh-12rem)] [&_[data-side-chat-pane]]:mt-2 [&_[data-side-chat-pane]]:overflow-hidden"
            : "min-h-28 @min-[665px]:min-h-36",
        )}
      >
        {showChat && ref && canReadThreads ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2>
                <MessagesSquareIcon />
                <T>Analyst chat</T>
              </h2>
              <Button
                variant="outline"
                size="xs"
                disabled={analystBusy}
                onClick={() => void diagnoseInChat()}
              >
                <T>New full diagnosis</T>
              </Button>
            </div>
            <WorkflowThreadPane viaEnvironmentId={environmentId} threadRef={ref} />
          </>
        ) : (
          <div className="grid flex-1 place-items-center gap-2 text-center">
            <Button disabled={analystBusy} onClick={() => void diagnoseInChat()}>
              <ScanSearchIcon />
              {opening
                ? gt`Starting…`
                : data?.suggestion
                  ? gt`Review pending diagnosis`
                  : data?.profile.entries?.length
                    ? gt`Run a new diagnosis`
                    : gt`Run the first diagnosis`}
            </Button>
            <p>
              <T>Uses the project model and may count toward your quota.</T>
            </p>
          </div>
        )}
      </section>
      <div className="@container min-w-0">
        <div data-mind-flow>
          <div data-mind-side>
            <div data-mind-chip>
              <DatabaseIcon />
              <div>
                <b>
                  <T>Mind practices</T>
                </b>
                <small>
                  <T>For this environment</T>
                </small>
              </div>
            </div>
            <div data-mind-chip>
              <LockKeyholeIcon />
              <div>
                <b>{title}</b>
                <small>
                  <T>Private project memory</T>
                </small>
              </div>
            </div>
          </div>
          <div data-mind-nucleus>
            <BrainCircuitIcon />
          </div>
          <div data-mind-side>
            <div data-mind-chip>
              <ScanSearchIcon />
              <div>
                <b>
                  <T>Coding agent</T>
                </b>
                <small>
                  {active
                    ? gt`Context enabled`
                    : data?.profile.enabled
                      ? gt`Review required`
                      : gt`Memory disabled`}
                </small>
              </div>
            </div>
          </div>
        </div>
        <div className="my-4 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 font-mono break-all" dir="ltr">
            {member.workspaceRoot}
          </p>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              handled.current = "";
              setStatus("");
              refreshTree((v) => v + 1);
              query.refresh();
            }}
            disabled={busy || query.isPending || !canRead}
          >
            <RefreshCwIcon />
            {query.isPending ? <T>Refreshing memory…</T> : <T>Refresh memory</T>}
          </Button>
        </div>
        <div role="status" className="mb-3 text-sm">
          {status}
        </div>
        {!canRead ? (
          <p>
            <T>Project memory requires permission to read project files and conversations.</T>
          </p>
        ) : (
          <>
            {query.error && (
              <div
                role="alert"
                className="min-w-0 rounded-2xl border border-border bg-card/35 p-4 mb-3"
              >
                <T>Memory could not be refreshed.</T>
                <p>{query.error}</p>
              </div>
            )}
            {data ? (
              <>
                {!editable && (
                  <p className="mb-3">
                    <T>You have read-only access to project memory.</T>
                  </p>
                )}
                <Editor
                  data={data}
                  environmentId={environmentId}
                  generateFlow={
                    analystBusy || staleLegacy ? undefined : () => void diagnoseInChat(true)
                  }
                  disabled={!writable || busy}
                  save={save}
                />
              </>
            ) : !query.error ? (
              <p>
                <T>Checking local sources…</T>
              </p>
            ) : null}
          </>
        )}
      </div>
      {access.canReadFiles && (
        <div className="min-w-0 rounded-2xl border border-border bg-card/35 p-4 flex h-80 flex-col overflow-hidden @min-[665px]:col-start-2 @min-[925px]:sticky @min-[925px]:top-3 @min-[925px]:col-start-auto @min-[925px]:h-[calc(100dvh-12rem)]">
          <h2>
            <FolderIcon />
            <T>Folder tree</T>
          </h2>
          <p>
            <T>Open a folder to view its subfolders. The Git badge identifies repositories.</T>
          </p>
          <div className="mt-2 min-h-0 flex-1 overflow-auto [&_button]:flex [&_button]:w-full [&_button]:cursor-pointer [&_button]:items-center [&_button]:gap-1.5 [&_button]:rounded-md [&_button]:px-1.5 [&_button]:py-1 [&_button:hover]:bg-muted [&_li>ul]:ms-3 [&_li>ul]:border-s [&_li>ul]:border-border [&_li>ul]:ps-1 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
            <FolderLevel key={treeVersion} member={member} segments={[]} />
          </div>
        </div>
      )}
    </div>
  );
}
function orderedSections(entries: readonly MindEntry[]) {
  const flow = entries.find((entry) => entry.topic === "Fluxograma");
  if (!flow) return entries;
  const rest = entries.filter((entry) => entry !== flow);
  rest.splice(rest.findIndex((entry) => entry.topic === "Arquitetura") + 1, 0, flow);
  return rest;
}
function Editor({
  data,
  environmentId,
  generateFlow,
  disabled,
  save,
}: {
  data: MindSnapshot;
  environmentId: EnvironmentId;
  generateFlow: (() => void) | undefined;
  disabled: boolean;
  save: SaveMind;
}) {
  const gt = useGT();
  const [noteDraft, edit] = useState<string | null>(null);
  const note = noteDraft ?? data.profile.note;
  const [pending, setPending] = useState<Practice | null>(null);
  const [forget, setForget] = useState(false);
  const newMemory = data.learning !== undefined;
  const staleLegacy =
    !newMemory && !!data.profile.fingerprint && data.profile.fingerprint !== data.fingerprint;
  const noteStale = data.noteStale ?? staleLegacy;
  const dirty = note !== data.profile.note;
  const publish = async (enabled: boolean) => {
    const saveNote = enabled && (data.profile.enabled || dirty);
    if (await save(mindProfileChange(data, enabled, saveNote ? note.trim() : undefined)))
      edit(null);
  };
  return (
    <div className="grid items-start gap-4">
      {newMemory && (
        <MindReview data={data} environmentId={environmentId} disabled={disabled} save={save} />
      )}
      <section className="min-w-0 rounded-2xl border border-border bg-card/35 p-4">
        <h2>
          <ScanSearchIcon />
          <T>Local diagnosis</T>
        </h2>
        <p>
          <T>Review project manifests and source references before activating memory.</T>
        </p>
        <details
          className="my-4 [&_summary]:cursor-pointer [&_summary]:font-medium [&_code]:my-1 [&_code]:block [&_code]:text-xs [&_code]:wrap-anywhere"
          open={!data.suggestion}
        >
          <summary>
            <T>
              <Plural n={data.facts.length} one="One source found">
                <Var>{data.facts.length}</Var> sources found
              </Plural>
            </T>
          </summary>
          <div>
            {data.facts.map((f) => (
              <div key={f.source}>
                <code>{f.source}</code>
                <p>{f.summary}</p>
              </div>
            ))}
            {!data.facts.length && (
              <p>
                <T>No known sources were found. You can add a private note below.</T>
              </p>
            )}
          </div>
        </details>
        {staleLegacy && (
          <p role="alert">
            <T>Sources changed. Approve an updated diagnosis to resume sending project memory.</T>
          </p>
        )}
        {data.suggestion && (
          <div className="my-3 rounded-lg bg-muted/60 p-3 text-sm wrap-anywhere">
            <b>
              <T>Analyst diagnosis awaiting review</T>
            </b>
            {data.suggestion.fingerprint !== data.fingerprint && (
              <p>
                <T>The sources changed after this diagnosis. Verify the references again.</T>
              </p>
            )}
            {data.suggestion.entries?.length ? (
              orderedSections(data.suggestion.entries).map((entry) => (
                <div key={entry.topic} className="my-3">
                  <b>{entry.topic}</b>
                  {entry.diagrams && <MindFlowcharts diagrams={entry.diagrams} />}
                  <p className="whitespace-pre-wrap">{entry.text}</p>
                  {entry.sources.length > 0 ? (
                    <>
                      <span className="block text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
                        <T>Confirmed files</T>
                      </span>
                      {entry.sources.map((file) => (
                        <code key={file}>{file}</code>
                      ))}
                    </>
                  ) : (
                    <p>
                      <T>No local path was confirmed.</T>
                    </p>
                  )}
                </div>
              ))
            ) : (
              <p>{data.suggestion.note}</p>
            )}
            <p>
              <T>Approval activates memory for future requests in this project.</T>
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="xs"
                disabled={
                  disabled ||
                  data.suggestion.fingerprint !== data.fingerprint ||
                  !data.suggestion.entries?.length
                }
                onClick={() => void save({ type: "approve" })}
              >
                <T>Approve diagnosis and activate</T>
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={disabled}
                onClick={() => void save({ type: "discard" })}
              >
                <T>Discard</T>
              </Button>
            </div>
          </div>
        )}
        {!newMemory &&
          orderedSections(data.profile.entries ?? []).map((entry) => (
            <details
              key={entry.topic}
              className="my-4 [&_summary]:cursor-pointer [&_summary]:font-medium [&_code]:my-1 [&_code]:block [&_code]:text-xs [&_code]:wrap-anywhere"
            >
              <summary>
                <T>
                  <Var>{entry.topic}</Var> · Approved
                </T>
              </summary>
              {entry.diagrams && <MindFlowcharts diagrams={entry.diagrams} />}
              <p className="whitespace-pre-wrap">{entry.text}</p>
              {entry.sources.map((file) => (
                <code key={file}>{file}</code>
              ))}
              <Button
                variant="ghost"
                size="xs"
                disabled={disabled}
                onClick={() => void save({ type: "remove", topic: entry.topic })}
              >
                <T>Remove from memory</T>
              </Button>
            </details>
          ))}
        {!!data.profile.entries?.length && !data.suggestion && (
          <div className="my-4 flex flex-wrap items-center gap-3">
            <Button
              size="xs"
              variant="outline"
              disabled={disabled || !generateFlow}
              onClick={generateFlow}
            >
              <GitBranchIcon />
              {data.profile.entries.some((e) => e.diagrams) ? (
                <T>Update flowcharts</T>
              ) : (
                <T>Generate flowcharts</T>
              )}
            </Button>
            <p className="min-w-44 flex-1">
              <T>
                Analyze only the modules and one request flow. This uses the project model and may
                count toward your quota.
              </T>
            </p>
          </div>
        )}
        <label className="block space-y-1">
          <b>
            <T>Private note (optional)</T>
          </b>
          <Textarea
            maxLength={1200}
            rows={3}
            value={note}
            disabled={disabled && noteDraft === null}
            onChange={(e) => edit(e.target.value)}
            placeholder={gt`Add conventions for this project`}
          />
        </label>
        {newMemory && noteStale && (
          <p className="my-2">
            <T>
              Review the private note and its references, then save it to include it in context
              again.
            </T>
          </p>
        )}
        <p>
          <T>
            Use this note for project conventions. The agent can see it when project memory is
            enabled and its references are current.
          </T>
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={disabled || (!newMemory && !data.facts.length && !note.trim())}
            onClick={() => void publish(true)}
          >
            {!data.profile.enabled
              ? gt`Approve and activate`
              : noteStale
                ? gt`Save and revalidate note`
                : gt`Save note`}
          </Button>
          {data.profile.enabled && (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || dirty}
              onClick={() => void publish(false)}
            >
              <T>Disable memory</T>
            </Button>
          )}
          {(data.profile.fingerprint || data.profile.enabled || newMemory) && (
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => setForget(!forget)}
            >
              <T>Forget project memory</T>
            </Button>
          )}
        </div>
        {forget && (
          <div className="my-3 rounded-lg bg-muted/60 p-3 text-sm wrap-anywhere">
            <T>Forget all saved project memory?</T>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                if (await save({ type: "forget" })) {
                  edit(null);
                  setForget(false);
                }
              }}
              disabled={disabled}
            >
              <T>Confirm deletion</T>
            </Button>
          </div>
        )}
      </section>
      {newMemory && (
        <MindApprovedKnowledge
          data={data}
          environmentId={environmentId}
          disabled={disabled}
          save={save}
        />
      )}
      <ContextPreview
        data={data}
        active={data.profile.enabled && !staleLegacy}
        noteStale={noteStale}
      />
      {newMemory && <MindEnvironmentPreferences data={data} disabled={disabled} save={save} />}
      <section className="min-w-0 rounded-2xl border border-border bg-card/35 p-4">
        <h2>
          <BookOpenIcon />
          <T>Mind practice library</T>
        </h2>
        <p>
          <T>Approve general practices for projects with memory enabled in this environment.</T>
        </p>
        {(Object.keys(practices) as Practice[]).map((k) => {
          const active = data.library.includes(k);
          return (
            <div
              className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5 border-t border-border pt-3 text-sm"
              key={k}
            >
              <span>{practices[k]}</span>
              <Button
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={() => setPending(pending === k ? null : k)}
              >
                {pending === k ? gt`Cancel` : active ? gt`Revoke` : gt`Review`}
              </Button>
              {pending === k && (
                <div className="my-3 rounded-lg bg-muted/60 p-3 text-sm wrap-anywhere col-span-2">
                  {active
                    ? gt`Remove this practice from projects using memory?`
                    : gt`Approve this practice for the environment?`}
                  <Button
                    size="xs"
                    disabled={disabled}
                    onClick={async () => {
                      if (await save({ type: "practice", key: k, approved: !active })) {
                        setPending(null);
                      }
                    }}
                  >
                    {active ? gt`Confirm removal` : gt`Approve practice`}
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}

function ContextPreview({
  data,
  active,
  noteStale,
}: {
  readonly data: MindSnapshot;
  readonly active: boolean;
  readonly noteStale: boolean;
}) {
  const gt = useGT();
  const [task, setTask] = useState("");
  const facts = selectFacts(data.facts, task);
  const knowledge =
    data.learning === undefined ? (data.profile.entries ?? []) : selectKnowledge(data, task);
  const note = noteStale ? "" : data.profile.note;
  return (
    <section className="min-w-0 rounded-2xl border border-border bg-card/35 p-4">
      <h2>
        <FileCode2Icon />
        <T>Knowledge preview</T>
      </h2>
      <p>
        <T>Enter an example task to see which approved references match in the main checkout.</T>
      </p>
      <label className="my-3 block space-y-1">
        <span className="block text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
          <T>Example task</T>
        </span>
        <Input value={task} maxLength={6000} onChange={(e) => setTask(e.target.value)} />
      </label>
      {!active ? (
        <p>
          <T>Project memory is currently out of context.</T>
        </p>
      ) : (
        <div className="my-3 rounded-lg bg-muted/60 p-3 text-sm wrap-anywhere [&_p]:my-1 [&_p]:whitespace-pre-wrap [&_p]:text-foreground [&_code]:block [&_code]:text-xs">
          <span className="block text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
            <T>Common practices</T>
          </span>
          {[...baseline, ...data.library.map((k) => practices[k])].map((practice) => (
            <p key={practice}>{practice}</p>
          ))}
          {!!data.preferences?.length && (
            <>
              <span className="block text-2xs font-semibold tracking-wide text-muted-foreground uppercase mt-3">
                <T>Environment preferences</T>
              </span>
              {data.preferences.map((preference) => (
                <p dir={textDirection(preference)} key={preference}>
                  {preference}
                </p>
              ))}
            </>
          )}
          <span className="block text-2xs font-semibold tracking-wide text-muted-foreground uppercase mt-3">
            <T>Project references</T>
          </span>
          {note && <p dir={textDirection(note)}>{note}</p>}
          {knowledge.map((entry) => (
            <div className="my-1.5" key={JSON.stringify(entry)}>
              <b>
                <MindTopic topic={entry.topic} />
              </b>
              <p dir={textDirection(entry.text)}>{entry.text}</p>
              {entry.sources.map((source) => (
                <code key={source}>{source}</code>
              ))}
            </div>
          ))}
          {facts.map((fact) => (
            <code key={fact}>{fact}</code>
          ))}
          {!facts.length && !note && !knowledge.length && (
            <p>
              <T>No project references match this task.</T>
            </p>
          )}
        </div>
      )}
      <p>
        <ShieldCheckIcon className="mr-1 inline size-4" />
        {gt`Terminal and tool permissions still apply.`}
      </p>
    </section>
  );
}
