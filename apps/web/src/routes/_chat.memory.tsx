import { createFileRoute } from "@tanstack/react-router";
import { T } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../state/server";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { threadEnvironment } from "../state/threads";
import { useQuietThreadShell } from "../state/entities";

import WorkflowThreadPane from "../components/workflows/WorkflowThreadPane";
import { MindFlowcharts } from "../components/MindFlowcharts";
import { newThreadId } from "../lib/utils";

import { FolderIcon, GitBranchIcon, ChevronRightIcon, MessagesSquareIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
import { AuthSettingsWriteScope, AuthFilesystemWriteScope } from "@t3tools/contracts/auth";
import {
  baseline,
  practices,
  type Practice,
  type MindSnapshot,
  type MindWrite,
  type MindEntry,
} from "@t3tools/contracts/mindBrain";
import { selectFacts } from "@t3tools/shared/mindBrain";
import { isElectron } from "../env";
import { useSettingsProjectGroups } from "../components/settings/useSettingsProjectGroups";
import type { SidebarProjectGroupMember } from "../sidebarProjectGrouping";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { SidebarInset, SidebarTrigger } from "../components/ui/sidebar";
import { Button } from "../components/ui/button";
import { filesystemEnvironment, useFilesystemReadAccess } from "../state/filesystem";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { useEnvironmentScope } from "../state/session";
import "./memory.css";

export const Route = createFileRoute("/_chat/memory")({ component: MemoryPage });

function MemoryPage() {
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
        <SidebarTrigger className="no-drag" />
        <BrainCircuitIcon className="size-4" />
        <span className="text-sm font-medium">Memória</span>
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mind-page">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1>Mind Brain</h1>
              <p>Veja o que o agente recebe em cada projeto.</p>
            </div>
            <label className="min-w-0 max-w-full">
              <span className="mind-label">Projeto ativo</span>
              <select
                aria-label="Projeto ativo"
                className="mind-field"
                value={selected?.member.physicalProjectKey ?? ""}
                onChange={(e) => {
                  pick(e.target.value);
                  sessionStorage.setItem("mind.project", e.target.value);
                }}
              >
                {!selected && <option value="">Selecione um projeto</option>}
                {options.map(({ member: m, title }) => (
                  <option key={m.physicalProjectKey} value={m.physicalProjectKey}>
                    {title} · {m.environmentLabel ?? "Local"} · {m.workspaceRoot}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {selected ? (
            <Checkout
              key={selected.member.physicalProjectKey}
              member={selected.member}
              title={selected.title}
            />
          ) : (
            <div className="mind-card">
              <h2>Escolha um projeto</h2>
              <p>Adicione uma pasta de projeto no menu lateral para iniciar o diagnóstico local.</p>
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
      <p>
        Pasta indisponível. <button onClick={query.refresh}>Tentar novamente</button>
      </p>
    );
  if (!query.data) return <p>Carregando…</p>;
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
              {folder.name}
              {folder.repository && (
                <span>
                  <GitBranchIcon />
                  Git
                </span>
              )}
            </button>
            {open && <FolderLevel member={member} segments={[...segments, folder.name]} />}
          </li>
        );
      })}
      {!query.data.folders.length && (
        <li>
          <p>Sem subpastas visíveis</p>
        </li>
      )}
      {query.data.truncated && (
        <li>
          <p>Mostrando as primeiras 150 pastas.</p>
        </li>
      )}
    </ul>
  );
}

function Checkout({ member, title }: { member: SidebarProjectGroupMember; title: string }) {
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
  const canEdit = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const query = useEnvironmentQuery(
    access.canReadFiles
      ? filesystemEnvironment.mindRead({ environmentId, input: { projectId: member.id } })
      : null,
  );
  const write = useAtomCommand(filesystemEnvironment.mindWrite, { reportFailure: false });
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const data = query.data;
  const stale = data && data.profile.fingerprint !== data.fingerprint;
  const active = data?.profile.enabled && !stale;
  const analystBusy =
    opening ||
    busy ||
    !data ||
    !!data.suggestion ||
    !access.canReadFiles ||
    !!(
      showChat &&
      shell.latestRun &&
      ["starting", "preparing", "queued", "waiting", "running"].includes(shell.latestRun.status)
    );
  const diagnoseInChat = async (flowOnly = false) => {
    if (analystBusy) return;
    const prompt = [
      "Mind Brain — diagnóstico do projeto atual, somente leitura.",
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
            commandId: CommandId.make(crypto.randomUUID()),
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
          setStatus(
            "Não foi possível iniciar o analista. Confira a conexão e o modelo configurado.",
          );
          return;
        }
        const id = result.value.threadId;
        sessionStorage.setItem(sessionKey, id);
        localStorage.setItem(sessionKey, id);
        setConversation(id);

        setStatus("");
      } catch {
        setStatus("Não foi possível iniciar o chat. Confira a conexão.");
      } finally {
        begin(false);
      }
      return;
    }
    setStatus("Escolha um modelo disponível nas configurações do projeto.");
  };
  const handled = useRef("");
  const completed =
    showChat && shell.latestRun?.status === "completed" ? shell.latestRun.runId : null;
  useEffect(() => {
    if (!completed || !ref || !data || !canEdit || !canWrite || busy) return;
    const key = sessionKey + ".captured";
    if (handled.current === completed || sessionStorage.getItem(key) === completed) return;
    handled.current = completed;
    if (data.suggestion) {
      sessionStorage.setItem(key, completed);
      return;
    }
    void write({
      environmentId,
      input: {
        projectId: member.id,
        revision: data.revision,
        change: { type: "capture", threadId: ref.threadId, runId: completed },
      },
    }).then((result) => {
      if (result._tag === "Failure") {
        sessionStorage.removeItem(key);
        setStatus(
          "O resumo ainda não foi recuperado. Atualize o diagnóstico para tentar novamente.",
        );
        return;
      }
      sessionStorage.setItem(key, completed);
      if (result.value.suggestion) {
        setStatus("Ficha preenchida pelo analista. Confira as referências antes de aprovar.");
        query.refresh();
      }
    });
  }, [
    completed,
    ref,
    data,
    canEdit,
    canWrite,
    busy,
    sessionKey,
    environmentId,
    member.id,
    query,
    write,
  ]);
  const save = async (change: MindWrite["change"]) => {
    if (!data || busy || !canEdit || !canWrite) return;
    setBusy(true);
    setStatus("Salvando…");
    try {
      const result = await write({
        environmentId,
        input: { projectId: member.id, revision: data.revision, change },
      });
      if (result._tag === "Failure") {
        setStatus(
          "Não foi possível salvar. Revise se há credenciais ou se a ficha mudou. Atualize o diagnóstico.",
        );
        return;
      }
      setStatus(
        change.type === "forget"
          ? "Ficha privada removida."
          : change.type === "practice"
            ? "Biblioteca da Mind atualizada."
            : "Ficha salva. A mudança vale para os próximos pedidos.",
      );
      query.refresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mind-layout">
      <section className="mind-chat mind-card">
        {showChat && ref ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2>
                <MessagesSquareIcon />
                Chat do analista
              </h2>
              <Button
                variant="outline"
                size="xs"
                disabled={analystBusy}
                onClick={() => void diagnoseInChat()}
              >
                Novo diagnóstico completo
              </Button>
            </div>
            <WorkflowThreadPane viaEnvironmentId={environmentId} threadRef={ref} />
          </>
        ) : (
          <div className="grid flex-1 place-items-center">
            <Button
              disabled={opening || !data || busy || !access.canReadFiles || !!data.suggestion}
              title="Inicia a análise no modelo configurado e pode consumir sua cota"
              onClick={() => void diagnoseInChat()}
            >
              <ScanSearchIcon />
              {opening
                ? "Iniciando…"
                : data?.suggestion
                  ? "Revise a ficha ao lado"
                  : data?.profile.entries?.length
                    ? "Executar novo diagnóstico"
                    : "Executar primeiro diagnóstico"}
            </Button>
          </div>
        )}
      </section>
      <div className="mind-middle">
        <div className="mind-flow">
          <div className="mind-side">
            <div className="mind-chip">
              <DatabaseIcon />
              <div>
                <b>Práticas da Mind</b>
                <small>
                  {baseline.length} padrões · {data?.library.length ?? 0} adicionais
                </small>
              </div>
            </div>
            <div className="mind-chip">
              <LockKeyholeIcon />
              <div>
                <b>{title}</b>
                <small>Memória privada</small>
              </div>
            </div>
          </div>
          <div className="mind-nucleus">
            <BrainCircuitIcon />
          </div>
          <div className="mind-side">
            <div className="mind-chip">
              <ScanSearchIcon />
              <div>
                <b>Agente de código</b>
                <small>
                  {active
                    ? "Contexto habilitado"
                    : data?.profile.enabled
                      ? "Revisão necessária"
                      : "Memória desativada"}
                </small>
              </div>
            </div>
          </div>
        </div>
        <div className="my-4 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 break-all">{member.workspaceRoot}</p>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              handled.current = "";
              setStatus("");
              refreshTree((v) => v + 1);
              query.refresh();
            }}
            disabled={busy || !access.canReadFiles}
          >
            <RefreshCwIcon /> Atualizar diagnóstico
          </Button>
        </div>
        <div role="status" className="mb-3 text-sm">
          {status}
        </div>
        {!access.canReadFiles ? (
          <p>É necessário acesso de leitura à pasta do projeto.</p>
        ) : query.error ? (
          <div role="alert" className="mind-card">
            Diagnóstico indisponível. Confira a conexão e a versão do servidor. <p>{query.error}</p>
          </div>
        ) : data ? (
          <Editor
            key={data.revision}
            data={data}
            generateFlow={analystBusy || stale ? undefined : () => void diagnoseInChat(true)}
            disabled={!canEdit || !canWrite || busy}
            save={save}
          />
        ) : (
          <p>Verificando as fontes locais…</p>
        )}
      </div>
      {access.canReadFiles && (
        <div className="mind-card mind-folders">
          <h2>
            <FolderIcon />
            Árvore de pastas
          </h2>
          <p>
            Abra uma pasta para ver suas subpastas. O selo Git identifica repositórios.
            Dependências, arquivos ocultos e pastas de dados são omitidos.
          </p>
          <div className="mind-tree">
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
  generateFlow,
  disabled,
  save,
}: {
  data: MindSnapshot;
  generateFlow: (() => void) | undefined;
  disabled: boolean;
  save: (change: MindWrite["change"]) => Promise<void>;
}) {
  const [note, edit] = useState(data.profile.note);
  const [task, setTask] = useState("");
  const [pending, setPending] = useState<Practice | null>(null);
  const [forget, setForget] = useState(false);
  const stale = !!data.profile.fingerprint && data.profile.fingerprint !== data.fingerprint;
  const dirty = note !== data.profile.note;
  const facts = selectFacts(data.facts, task);
  const publish = (enabled: boolean) =>
    save({
      type: "profile",
      profile: { enabled, note: note.trim(), fingerprint: data.fingerprint },
    });
  return (
    <div className="mind-grid">
      <section className="mind-card">
        <h2>
          <ScanSearchIcon />
          Diagnóstico local
        </h2>
        <p>
          Leitura de manifestos e verificação de referências conhecidas. Confira as fontes antes de
          ativar.
        </p>
        <details className="mind-sources" open={!data.suggestion}>
          <summary>{data.facts.length} fontes encontradas</summary>
          <div>
            {data.facts.map((f) => (
              <div key={f.source}>
                <code>{f.source}</code>
                <p>{f.summary}</p>
              </div>
            ))}
            {!data.facts.length && (
              <p>Nenhuma fonte reconhecida. Adicione uma orientação manual para este projeto.</p>
            )}
          </div>
        </details>
        {stale && (
          <p role="alert">
            Fontes alteradas. O envio de contexto está suspenso até nova aprovação.
          </p>
        )}
        {data.suggestion && (
          <div className="mind-confirm" style={{ display: "block" }}>
            <b>Sugestão do agente · aguardando revisão</b>
            {data.suggestion.fingerprint !== data.fingerprint && (
              <p>As fontes mudaram desde a análise. Verifique as referências novamente.</p>
            )}
            {data.suggestion.entries?.length ? (
              orderedSections(data.suggestion.entries).map((entry) => (
                <div key={entry.topic} className="my-3">
                  <b>{entry.topic}</b>
                  {entry.diagrams && <MindFlowcharts diagrams={entry.diagrams} />}
                  <p className="whitespace-pre-wrap">{entry.text}</p>
                  {entry.sources.length > 0 ? (
                    <>
                      <span className="mind-label">Arquivos localizados</span>
                      {entry.sources.map((file) => (
                        <code key={file}>{file}</code>
                      ))}
                    </>
                  ) : (
                    <p>Sem caminho local confirmado.</p>
                  )}
                </div>
              ))
            ) : (
              <p>{data.suggestion.note}</p>
            )}
            <p>
              A aprovação ativa a ficha e envia as seções aprovadas ao provedor nos próximos pedidos
              deste projeto.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="xs"
                disabled={
                  disabled ||
                  dirty ||
                  data.suggestion.fingerprint !== data.fingerprint ||
                  !data.suggestion.entries?.length
                }
                onClick={() => void save({ type: "approve" })}
              >
                Aprovar ficha e ativar
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={disabled || dirty}
                onClick={() => void save({ type: "discard" })}
              >
                Descartar
              </Button>
            </div>
          </div>
        )}
        {orderedSections(data.profile.entries ?? []).map((entry) => (
          <details key={entry.topic} className="mind-sources">
            <summary>{entry.topic} · aprovado</summary>
            {entry.diagrams && <MindFlowcharts diagrams={entry.diagrams} />}
            <p className="whitespace-pre-wrap">{entry.text}</p>
            {entry.sources.map((file) => (
              <code key={file}>{file}</code>
            ))}
            <Button
              variant="ghost"
              size="xs"
              disabled={disabled || dirty}
              onClick={() => void save({ type: "remove", topic: entry.topic })}
            >
              Remover da memória
            </Button>
          </details>
        ))}
        {!!data.profile.entries?.length && !data.suggestion && (
          <div className="my-4 flex flex-wrap items-center gap-3">
            <Button
              size="xs"
              variant="outline"
              disabled={disabled || dirty || !generateFlow}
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
        <label>
          <b>Anotação privada opcional</b>
          <textarea
            className="mind-field"
            maxLength={1200}
            value={note}
            disabled={disabled}
            onChange={(e) => edit(e.target.value)}
            placeholder="Registre aqui as convenções específicas deste projeto."
          />
        </label>
        <p>
          Não inclua dados pessoais ou credenciais. Ao ativar, o resumo e esta anotação acompanham
          as próximas tarefas normais na pasta principal até o provedor escolhido.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={disabled || (!data.facts.length && !note.trim())}
            onClick={() => void publish(true)}
          >
            {!data.profile.enabled
              ? "Aprovar e ativar"
              : stale
                ? "Aprovar nova versão"
                : "Salvar revisão"}
          </Button>
          {data.profile.enabled && (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || dirty}
              onClick={() => void publish(false)}
            >
              Desativar
            </Button>
          )}
          {data.profile.fingerprint && (
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => setForget(!forget)}
            >
              Esquecer
            </Button>
          )}
        </div>
        {forget && (
          <div className="mind-confirm">
            Apagar a ficha privada salva? As conversas anteriores não serão alteradas.
            <Button
              size="sm"
              variant="outline"
              onClick={() => void save({ type: "forget" })}
              disabled={disabled}
            >
              Confirmar exclusão
            </Button>
          </div>
        )}
      </section>
      <div className="flex min-w-0 flex-col gap-4">
        <section className="mind-card">
          <h2>
            <FileCode2Icon />
            Prévia do contexto
          </h2>
          <p>
            Digite uma tarefa para ver as referências selecionadas localmente, sem chamar o modelo.
          </p>
          <input
            className="mind-field"
            value={task}
            maxLength={500}
            onChange={(e) => setTask(e.target.value)}
            aria-label="Tarefa de exemplo"
            placeholder="Ex. Criar um modal no painel administrativo"
          />
          <div className="mind-preview">
            <span className="mind-label">Mind · práticas comuns</span>
            {[...baseline, ...data.library.map((k) => practices[k])].map((o) => (
              <p key={o}>{o}</p>
            ))}
            <span className="mind-label mt-3">Projeto · dados privados</span>
            {note && <p>{note}</p>}
            {data.profile.entries?.map((e) => (
              <p key={e.topic}>
                <b>{e.topic}</b> · {e.text}
              </p>
            ))}
            {facts.map((f) => (
              <code key={f}>{f}</code>
            ))}
            {!facts.length && !note && !data.profile.entries?.length && (
              <p>Sem referências para este pedido.</p>
            )}
          </div>
          <p>
            <ShieldCheckIcon className="mr-1 inline size-4" />O filtro se aplica à memória. As
            permissões do terminal e das demais ferramentas continuam independentes.
          </p>
        </section>
        <section className="mind-card">
          <h2>
            <BookOpenIcon />
            Biblioteca da Mind
          </h2>
          <p>
            Somente estas práticas genéricas podem ser aprovadas para todos os projetos ativos deste
            servidor. A anotação privada permanece separada.
          </p>
          {(Object.keys(practices) as Practice[]).map((k) => {
            const active = data.library.includes(k);
            return (
              <div className="mind-practice" key={k}>
                <span>{practices[k]}</span>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={disabled || dirty}
                  onClick={() => setPending(pending === k ? null : k)}
                >
                  {pending === k ? "Cancelar" : active ? "Revogar" : "Revisar"}
                </Button>
                {pending === k && (
                  <div className="mind-confirm col-span-2">
                    {active ? "Remover dos projetos ativos?" : "Compartilhar apenas o texto acima?"}
                    <Button
                      size="xs"
                      disabled={disabled || dirty}
                      onClick={() => void save({ type: "practice", key: k, approved: !active })}
                    >
                      {active ? "Confirmar remoção" : "Aprovar para a Mind"}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
          {dirty && <p>Salve a ficha antes de alterar a biblioteca.</p>}
        </section>
      </div>
    </div>
  );
}
