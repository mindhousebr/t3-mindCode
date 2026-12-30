// oxlint-disable-next-line effecttsgo/node-builtin-import -- o `gh` simulado é um processo à parte, lido fora do Effect.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- idem.
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { afterAll, beforeAll } from "vite-plus/test";

import WorkflowsMigration from "../persistence/Migrations/110_Workflows.ts";
import WorkflowSkippedRunsMigration from "../persistence/Migrations/113_WorkflowSkippedRuns.ts";
import WorkflowRunTagsMigration from "../persistence/Migrations/115_WorkflowRunTags.ts";
import WorkflowMailSenderMigration from "../persistence/Migrations/117_WorkflowMailSender.ts";
import WorkflowPoolsMigration from "../persistence/Migrations/118_WorkflowPools.ts";
import WorkflowRunSubjectMigration from "../persistence/Migrations/119_WorkflowRunSubject.ts";
import WorkflowOpenedRunReceiptsMigration from "../persistence/Migrations/122_WorkflowOpenedRunReceipts.ts";
import WorkflowRunTagIndexMigration from "../persistence/Migrations/123_WorkflowRunTagIndex.ts";
import WorkflowRunResultPreviewsMigration from "../persistence/Migrations/131_WorkflowRunResultPreviews.ts";
import WorkflowStepMessageMigration from "../persistence/Migrations/182_WorkflowStepMessage.ts";
import * as T3 from "./api.ts";
import type { WorkflowDefinition } from "./workflow.ts";
import { type AgentResult, WorkflowAgents } from "./WorkflowAgents.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import { Issue, unavailable, WorkflowForge, type IssueMove } from "./WorkflowForge.ts";
import * as Workflows from "./Workflows.ts";

const decodeIssue = Schema.decodeSync(Issue);
const PASTA = "/home/me/app";
const PR = "https://github.com/me/app/pull/7";
const COLUNAS = [
  "A fazer",
  "Em desenvolvimento",
  "Em teste",
  "Para produção",
  "Validar em produção",
  "Concluído",
];
const pronto = {
  situacao: "pronto",
  pergunta: "",
  prUrl: PR,
  resumo: "O telefone agora é opcional.",
  passosQA: ["Cadastrar um cliente sem telefone"],
  resultadoEsperado: "O cliente é salvo.",
  testesExecutados: ["Testes do cadastro: passaram"],
};
const duvida = { ...pronto, situacao: "duvida", pergunta: "O telefone some da tela?", prUrl: "" };

let pasta: string;
let definicoes: ReadonlyArray<WorkflowDefinition>;
beforeAll(async () => {
  pasta = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "esteira-"));
  // Responde como o `gh` a partir de um arquivo que o teste muda.
  NodeFS.writeFileSync(
    NodePath.join(pasta, "gh.mjs"),
    `import { appendFileSync, readFileSync } from "node:fs";
     const github = JSON.parse(readFileSync(new URL("./github.json", import.meta.url), "utf8"));
     const envios = new URL("./envios.txt", import.meta.url);
     const enviado = readFileSync(envios, "utf8") !== "";
     const pedido = process.argv.slice(2).join(" ");
     const sha = pedido.includes("prod.yml") ? "p1" : "h1";
     const repeticoes = new URL("./repeticoes.txt", import.meta.url);
     const repetidas = readFileSync(repeticoes, "utf8").length;
     if (pedido.includes("rerun-failed-jobs")) { appendFileSync(repeticoes, "x"); process.exit(0); }
     if (pedido.endsWith("/logs")) { console.log(github.log + "\\n##[error]Process completed"); process.exit(0); }
     if (github.recuperaEm !== undefined && repetidas >= github.recuperaEm) github.publicados.push(sha);
     // "NA_TERCEIRA" é o merge que acontece com o vigia já olhando.
     if (pedido.startsWith("pr view") && github.pr.state === "NA_TERCEIRA") {
       const vistas = new URL("./vistas.txt", import.meta.url);
       appendFileSync(vistas, "x");
       github.pr.state = readFileSync(vistas, "utf8").length < 3 ? "OPEN" : "MERGED";
     }
     if (pedido.includes("/merges")) {
       if (github.conflito) { console.error("gh: Merge conflict (HTTP 409)"); process.exit(1); }
       appendFileSync(envios, pedido + "\\n");
       process.exit(0);
     }
     console.log(JSON.stringify(
       pedido.startsWith("pr view") ? github.pr
       : pedido.includes("/runs?") ? { workflow_runs: [
             { head_sha: "h1", event: "pull_request", conclusion: "success" },
             ...(github.publicando ? [{ head_sha: sha, event: "push", conclusion: null }] : []),
             { id: 7, head_sha: sha, event: "push", conclusion: "failure", html_url: "https://github.com/me/app/actions/runs/7" },
             // O filtro por situação do GitHub demora a mostrar uma publicação que acabou de terminar.
             ...(github.publicados.includes(sha) && !pedido.includes("status=") ? [{ head_sha: sha, event: "push", conclusion: "success" }] : []),
           ] }
       : pedido.includes("/jobs?") ? { jobs: [{ id: 70, conclusion: "failure" }] }
       : pedido.includes("actions/runs/7") ? { status: "completed", conclusion: "failure", run_attempt: repetidas + 1 }
       : pedido.endsWith("...main") ? { status: enviado ? "ahead" : "diverged" }
       : { status: "ahead" }));`,
  );
  NodeFS.writeFileSync(
    NodePath.join(pasta, "config.json"),
    JSON.stringify({
      usuario: "maxcode",
      autorizados: ["Administrador Mind"],
      gh: [process.execPath, NodePath.join(pasta, "gh.mjs")],
      projetos: [
        {
          nome: "App",
          pasta: PASTA,
          quadro: "quadro-1",
          repo: "me/app",
          homologacao: { branch: "develop", workflow: "homolog.yml", url: "https://hml.app" },
          producao: { branch: "main", workflow: "prod.yml", url: "https://app" },
        },
      ],
    }),
  );
  process.env.ESTEIRA_CONFIG = NodePath.join(pasta, "config.json");
  process.env.ESTEIRA_AJUSTES = NodePath.join(pasta, "settings.json");
  Object.assign(globalThis, { T3, Effect, Schema, Option });
  definicoes = (await import(new URL("../../../../workflows/esteira.ts", import.meta.url).href))
    .default;
});
afterAll(() => {
  delete process.env.ESTEIRA_CONFIG;
  delete process.env.ESTEIRA_AJUSTES;
  NodeFS.rmSync(pasta, { recursive: true, force: true });
});

const cenario = (respostas: Array<Partial<AgentResult>>) => {
  const github = (
    publicados: ReadonlyArray<string>,
    state = "MERGED",
    conflito = false,
    publicando = false,
    falha: { readonly log: string; readonly recuperaEm?: number } = { log: "Permission denied" },
  ) =>
    NodeFS.writeFileSync(
      NodePath.join(pasta, "github.json"),
      JSON.stringify({
        pr: { state, baseRefName: "develop", mergeCommit: { oid: "c1" } },
        publicados,
        conflito,
        publicando,
        ...falha,
      }),
    );
  github([], "OPEN");
  NodeFS.writeFileSync(NodePath.join(pasta, "envios.txt"), "");
  NodeFS.writeFileSync(NodePath.join(pasta, "repeticoes.txt"), "");
  const repeticoes = () =>
    NodeFS.readFileSync(NodePath.join(pasta, "repeticoes.txt"), "utf8").length;
  const envios = () =>
    NodeFS.readFileSync(NodePath.join(pasta, "envios.txt"), "utf8").split("\n").filter(Boolean);
  let relogio = Date.parse("2027-01-01T00:00:00Z");
  const agora = () => DateTime.formatIso(DateTime.makeUnsafe((relogio += 1000)));
  const quadro = {
    coluna: "A fazer",
    semColuna: "",
    leiturasVelhas: 0,
    responsavel: "maxcode",
    autor: "Administrador Mind",
    /** Outro cartão que já entrou em homologação. */
    outro: null as string | null,
    comentarios: [] as Array<{ autor: string; corpo: string; em: string }>,
    movimentos: [] as Array<string>,
    turnos: [] as Array<{ brief: string; thread: string | undefined; launch: unknown }>,
  };
  const linha = () =>
    decodeIssue({
      projectId: "project-1",
      projectTitle: "app",
      tracker: "kanban",
      host: "task.example.com",
      scope: "quadro-1",
      key: "12",
      displayKey: "#12",
      title: "Telefone obrigatório",
      url: "https://task.example.com/12",
      author: { login: quadro.autor, name: null, avatarUrl: null },
      state: { name: quadro.coluna, category: "open" },
      createdAt: "2027-01-01T00:00:00Z",
      updatedAt: "2027-01-01T00:00:00Z",
      closedAt: null,
      assignees: [{ login: quadro.responsavel, name: null, avatarUrl: null }],
      labels: [],
      commentCount: 0,
    });
  const dizer = (autor: string, corpo: string) =>
    quadro.comentarios.unshift({ autor, corpo, em: agora() });
  let avisarMovimento: (movido: IssueMove) => void = () => {};
  const forge = WorkflowForge.of({
    ...unavailable,
    issues: {
      ...unavailable.issues,
      moves: Stream.callback<IssueMove>((fila) =>
        Effect.sync(() => {
          avisarMovimento = (movido) => void Queue.offerUnsafe(fila, movido);
        }),
      ),
      list: ({ assignee }) =>
        Effect.sync(() =>
          assignee === undefined || assignee === quadro.responsavel
            ? [
                { ...linha(), scope: "me/app", key: "99" },
                linha(),
                ...(quadro.outro === null
                  ? []
                  : [
                      {
                        ...linha(),
                        key: "13",
                        displayKey: "#13",
                        state: { name: quadro.outro, category: "open" as const },
                      },
                    ]),
              ]
            : [],
        ),
      read: () =>
        Effect.sync(
          () =>
            ({
              ...linha(),
              // O servidor guarda a leitura do cartão por um tempo, e a listagem não.
              ...(quadro.leiturasVelhas-- > 0
                ? { assignees: [], updatedAt: "2026-12-31T00:00:00Z", body: "Texto antigo." }
                : { body: "Não salva cliente sem telefone." }),
              states: COLUNAS.filter((nome) => nome !== quadro.semColuna).map((name) => ({
                name,
                category: "open",
              })),
              comments: quadro.comentarios.map(({ autor, corpo, em }, indice) => ({
                id: String(indice),
                author: { login: autor, name: autor, avatarUrl: null },
                body: corpo,
                createdAt: em,
                url: null,
              })),
            }) as never,
        ),
      comment: (_issue, corpo) => Effect.sync(() => void dizer("maxcode", corpo)),
      setState: (_issue, coluna) =>
        Effect.sync(() => {
          quadro.coluna = coluna;
          quadro.movimentos.push(coluna);
        }),
    },
  });
  /** O que uma pessoa faz no quadro enquanto a sessão trabalha. */
  const durante = { turno: (_n: number) => {} };
  const agentes = WorkflowAgents.of({
    start: (input) =>
      Effect.sync(() => {
        quadro.turnos.push({ brief: input.prompt, thread: input.thread, launch: input.launch });
        durante.turno(quadro.turnos.length - 1);
        return { threadId: input.thread ?? "conversa-1", turnId: String(quadro.turnos.length - 1) };
      }),
    result: (turno) =>
      Effect.sync(() => ({
        ending: "completed" as const,
        detail: "",
        reply: "",
        ...respostas[Number(turno.turnId)],
      })),
    interrupt: () => Effect.succeed("ended" as const),
  });
  const banco = NodeSqliteClient.layer({
    filename: NodePath.join(NodeFS.mkdtempSync(NodePath.join(pasta, "db-")), "state.sqlite"),
  });
  const rodar = <A, E>(uso: Effect.Effect<A, E, Workflows.Workflows>) =>
    Effect.gen(function* () {
      yield* Effect.provide(
        WorkflowsMigration.pipe(
          Effect.andThen(WorkflowSkippedRunsMigration),
          Effect.andThen(WorkflowRunTagsMigration),
          Effect.andThen(WorkflowMailSenderMigration),
          Effect.andThen(WorkflowPoolsMigration),
          Effect.andThen(WorkflowRunSubjectMigration),
          Effect.andThen(WorkflowOpenedRunReceiptsMigration),
          Effect.andThen(WorkflowRunTagIndexMigration),
          Effect.andThen(WorkflowRunResultPreviewsMigration),
          Effect.andThen(WorkflowStepMessageMigration),
        ),
        banco,
      );
      // O cartão 13 já passou pela esteira; só entra no quadro quando o teste o mostra.
      yield* Effect.provide(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const registro = JSON.stringify({ rodada: 1, estado: "homologacao", commit: "c0" });
          yield* sql`INSERT INTO workflow_store (key, value_json, updated_at)
            VALUES ('esteira/cartao/quadro-1#13', ${registro}, ${agora()})`;
        }),
        banco,
      );
      // Sem a agenda, só anda o ciclo que o teste pede.
      const motor = WorkflowEngine.layer(
        definicoes.map((definicao) => ({
          ...definicao,
          triggers: definicao.triggers.filter(
            ({ kind }) => kind === "webhook" || kind === "issuesMoved",
          ),
        })),
      ).pipe(
        Layer.provide(Layer.succeed(WorkflowAgents, agentes)),
        Layer.provide(Layer.succeed(WorkflowForge, forge)),
        Layer.provide(banco),
        Layer.provide(NodeCrypto.layer),
      );
      return yield* Effect.raceFirst(
        Effect.scoped(Effect.provide(uso, motor)),
        Effect.forever(TestClock.adjust("1 second")),
      );
    });
  /** Um ciclo do vigia, até ele e o que ele iniciou pararem de andar. */
  const ciclo = Effect.gen(function* () {
    const workflows = yield* Workflows.Workflows;
    const { runId } = yield* workflows.start("esteira-vigia", { scheduledAt: agora() } as never, {
      idempotencyKey: `ciclo-${relogio}`,
    });
    yield* workflows.waitFor(runId, (run) =>
      ["completed", "skipped", "stopped", "paused"].includes(run.status),
    );
    for (const run of yield* workflows.list()) {
      if (run.workflow !== "esteira-cartao") continue;
      yield* workflows.waitFor(
        run.runId,
        (visto) =>
          !["running", "waiting"].includes(visto.status) ||
          (visto.status === "waiting" && (visto.detail ?? "").startsWith("resposta-")),
      );
    }
    return yield* workflows.get(runId);
  });
  /** Alguém arrasta o cartão no quadro do Mind Code. */
  const arrastar = (coluna: string) =>
    Effect.sync(() => {
      quadro.coluna = coluna;
      const { projectId, tracker, host, scope, key } = linha();
      avisarMovimento({ projectId, tracker, host, scope, key, state: coluna });
    });
  return { arrastar, quadro, github, envios, repeticoes, dizer, rodar, ciclo, durante };
};
const rodadas = Effect.gen(function* () {
  const todas = yield* (yield* Workflows.Workflows).list();
  return todas.filter((run) => run.workflow === "esteira-cartao");
});

it.effect("leva o cartão de A fazer a Concluído, com reprovação do QA no caminho", () => {
  const { quadro, github, envios, dizer, rodar, ciclo } = cenario([
    { output: pronto },
    { output: pronto },
  ]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      assert.equal(quadro.coluna, "Em desenvolvimento");
      assert.lengthOf(quadro.turnos, 1);
      assert.deepInclude(quadro.turnos[0]!.launch, {
        workspace: {
          type: "worktree",
          baseRef: "develop",
          startFromOrigin: true,
        },
      });
      yield* ciclo;
      assert.lengthOf(quadro.turnos, 1);

      // Integrado, mas ainda não publicado: o QA não é chamado.
      github([]);
      yield* ciclo;
      assert.equal(quadro.coluna, "Em desenvolvimento");
      github(["h1"]);
      yield* ciclo;
      assert.equal(quadro.coluna, "Em teste");
      assert.include(quadro.comentarios[0]!.corpo, "https://hml.app");

      dizer("Ruan", "Ainda falha no celular");
      quadro.coluna = "A fazer";
      github(["h1"], "OPEN");
      yield* ciclo;
      assert.lengthOf(quadro.turnos, 2);
      assert.include(quadro.turnos[1]!.brief, "Ruan: Ainda falha no celular");
      assert.include(quadro.turnos[1]!.brief, PR);

      github(["h1"]);
      yield* ciclo;
      assert.equal(quadro.coluna, "Em teste");
      yield* ciclo;
      assert.lengthOf(envios(), 0);

      // O QA aprova: publica uma vez, avisa da falha e só anda com a produção no ar.
      quadro.coluna = "Para produção";
      yield* ciclo;
      yield* ciclo;
      yield* ciclo;
      assert.lengthOf(envios(), 1);
      assert.include(envios()[0], "base=main");
      assert.include(envios()[0], "head=c1");
      assert.equal(quadro.coluna, "Para produção");
      assert.lengthOf(
        quadro.comentarios.filter(({ corpo }) => corpo.includes("publicação em produção falhou")),
        1,
      );
      github(["h1", "p1"]);
      yield* ciclo;
      assert.equal(quadro.coluna, "Validar em produção");
      assert.include(quadro.comentarios[0]!.corpo, "https://app");
      quadro.coluna = "Concluído";
      yield* ciclo;
      yield* ciclo;
      assert.lengthOf(yield* rodadas, 2);
      assert.deepStrictEqual(quadro.movimentos, [
        "Em desenvolvimento",
        "Em teste",
        "Em desenvolvimento",
        "Em teste",
        "Validar em produção",
      ]);
    }),
  );
});

it.effect("não publica junto um cartão que o QA ainda não aprovou, nem com conflito", () => {
  const { quadro, github, envios, rodar, ciclo } = cenario([{ output: pronto }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      github(["h1"]);
      yield* ciclo;
      assert.equal(quadro.coluna, "Em teste");
      quadro.outro = "Em teste";
      quadro.coluna = "Para produção";
      yield* ciclo;
      yield* ciclo;
      assert.lengthOf(envios(), 0);
      assert.lengthOf(
        quadro.comentarios.filter(({ corpo }) => corpo.includes("#13")),
        1,
      );
      quadro.outro = "Para produção";
      github(["h1"], "MERGED", true);
      yield* ciclo;
      assert.lengthOf(envios(), 0);
      assert.include(quadro.comentarios[0]!.corpo, "conflito");
      github(["h1"]);
      yield* ciclo;
      assert.isAtLeast(envios().length, 1);
    }),
  );
});

it.effect("a dúvida vira pergunta e a resposta continua na mesma sessão", () => {
  const { quadro, rodar, ciclo } = cenario([{ output: duvida }, { output: pronto }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      const workflows = yield* Workflows.Workflows;
      const [run] = yield* rodadas;
      assert.include(quadro.comentarios[0]!.corpo, duvida.pergunta);
      yield* workflows.answer(run!.runId, "resposta-1", {
        choice: "Responder",
        reason: "Continua na tela, só deixa de ser obrigatório.",
      });
      yield* workflows.waitFor(run!.runId, (visto) => visto.status === "completed");
      assert.equal(quadro.turnos[1]!.thread, "conversa-1");
      assert.include(quadro.turnos[1]!.brief, "Continua na tela");
      assert.include(quadro.comentarios[0]!.corpo, PR);
    }),
  );
});

it.effect("não toca em cartão de outra pessoa nem de autor não autorizado", () => {
  const { quadro, rodar, ciclo } = cenario([]);
  return rodar(
    Effect.gen(function* () {
      quadro.responsavel = "ruan";
      yield* ciclo;
      quadro.responsavel = "maxcode";
      quadro.autor = "Visitante";
      yield* ciclo;
      assert.deepStrictEqual([quadro.turnos, quadro.movimentos, quadro.comentarios], [[], [], []]);
    }),
  );
});

it.effect("para se o cartão passar a outra pessoa durante a demanda", () => {
  const { quadro, rodar, ciclo } = cenario([{ output: duvida }, { output: pronto }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      const workflows = yield* Workflows.Workflows;
      const [run] = yield* rodadas;
      quadro.responsavel = "ruan";
      yield* workflows.answer(run!.runId, "resposta-1", { choice: "Responder", reason: "Sim." });
      yield* workflows.waitFor(run!.runId, (visto) => visto.status === "stopped");
      assert.lengthOf(quadro.turnos, 1);
      assert.include(quadro.comentarios[0]!.corpo, "mudou");
    }),
  );
});

it.effect("devolver durante a sessão não publica o PR daquela rodada", () => {
  const { quadro, rodar, ciclo, durante } = cenario([{ output: pronto }, { output: pronto }]);
  durante.turno = (n) => {
    if (n === 0) quadro.coluna = "A fazer";
  };
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      assert.isFalse(quadro.comentarios.some(({ corpo }) => corpo.includes("PR pronto")));
      yield* ciclo;
      assert.lengthOf(quadro.turnos, 2);
      assert.include(quadro.comentarios[0]!.corpo, "PR pronto");
    }),
  );
});

it.effect("cancelar não reabre a demanda até o cartão sair de A fazer e voltar", () => {
  const { quadro, rodar, ciclo } = cenario([{ output: duvida }, { output: pronto }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      const workflows = yield* Workflows.Workflows;
      const [run] = yield* rodadas;
      yield* workflows.cancel(run!.runId);
      yield* workflows.waitFor(run!.runId, (visto) => visto.status === "cancelled");
      quadro.coluna = "A fazer";
      yield* ciclo;
      assert.lengthOf(yield* rodadas, 1);
      quadro.coluna = "Em desenvolvimento";
      yield* ciclo;
      quadro.coluna = "A fazer";
      yield* ciclo;
      assert.lengthOf(yield* rodadas, 2);
    }),
  );
});

it.effect("uma ação que falha não segura os outros cartões", () => {
  const { quadro, github, rodar, ciclo } = cenario([{ output: pronto }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      github(["h1"]);
      quadro.semColuna = "Em teste";
      const falho = yield* ciclo;
      assert.equal(falho.run.status, "completed");
      assert.include(JSON.stringify(falho.run.result), "Em teste");
      quadro.semColuna = "";
      yield* ciclo;
      assert.equal(quadro.coluna, "Em teste");
      assert.lengthOf(
        quadro.comentarios.filter(({ corpo }) => corpo.includes("Pronto para testar")),
        1,
      );
    }),
  );
});

it.effect("espera a leitura guardada do cartão alcançar o que a listagem mostrou", () => {
  const { quadro, rodar, ciclo } = cenario([{ output: pronto }]);
  quadro.leiturasVelhas = 2;
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      assert.lengthOf(quadro.turnos, 1);
      assert.include(quadro.turnos[0]!.brief, "Não salva cliente sem telefone.");
    }),
  );
});

it.effect("a sessão que falha avisa no cartão e não tenta sem fim", () => {
  const { quadro, rodar, ciclo } = cenario([{ ending: "stopped", detail: "parada" }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      yield* ciclo;
      assert.lengthOf(quadro.turnos, 1);
      assert.equal(quadro.coluna, "Em desenvolvimento");
      assert.include(quadro.comentarios[0]!.corpo, "parou nesta demanda");
    }),
  );
});

const acompanhamentos = Effect.gen(function* () {
  const todas = yield* (yield* Workflows.Workflows).list();
  return todas.filter((run) => run.workflow === "esteira-publicacao");
});
const comEtiqueta = (runId: string, etiqueta: string) =>
  Effect.flatMap(Workflows.Workflows, (workflows) =>
    workflows.waitFor(runId, (run) => run.tags?.[0] === etiqueta),
  );

it.effect("move o cartão assim que a publicação termina, sem outro ciclo do vigia", () => {
  const { quadro, github, rodar, ciclo } = cenario([{ output: pronto }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      const workflows = yield* Workflows.Workflows;
      const [run] = yield* acompanhamentos;
      const esperando = yield* workflows.waitFor(run!.runId, (visto) => visto.status === "waiting");
      assert.deepStrictEqual(esperando.tags, ["Aguardando merge"]);

      github([], "MERGED", false, true);
      yield* ciclo;
      yield* comEtiqueta(run!.runId, "Publicando em homologação");
      assert.equal(quadro.coluna, "Em desenvolvimento");
      github(["h1"]);
      yield* workflows.waitFor(run!.runId, (visto) => visto.status === "completed");
      assert.equal(quadro.coluna, "Em teste");

      quadro.coluna = "Para produção";
      github(["h1"], "MERGED", false, true);
      yield* ciclo;
      const producao = (yield* acompanhamentos).find(({ runId }) => runId !== run!.runId)!;
      yield* comEtiqueta(producao.runId, "Publicando em produção");
      github(["h1", "p1"]);
      yield* workflows.waitFor(producao.runId, (visto) => visto.status === "completed");
      assert.equal(quadro.coluna, "Validar em produção");
      assert.deepStrictEqual(quadro.movimentos, [
        "Em desenvolvimento",
        "Em teste",
        "Validar em produção",
      ]);
    }),
  );
});

it.effect("percebe no mesmo ciclo o merge feito enquanto o vigia olha", () => {
  const { github, rodar, ciclo } = cenario([{ output: pronto }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      const [run] = yield* acompanhamentos;
      github([], "NA_TERCEIRA", false, true);
      yield* ciclo;
      yield* comEtiqueta(run!.runId, "Publicando em homologação");
    }),
  );
});

it.effect(
  "o aviso do GitHub leva o cartão adiante sem o vigia, e o de fora não mexe em nada",
  () => {
    const { quadro, github, rodar, ciclo } = cenario([{ output: pronto }]);
    return rodar(
      Effect.gen(function* () {
        yield* ciclo;
        const workflows = yield* Workflows.Workflows;
        const [run] = yield* acompanhamentos;
        const [hook] = yield* workflows.hooks;
        const [, , , hookId, token] = hook!.path.split("/");
        let entrega = 0;
        const avisar = (evento: string, action: string, repo = "me/app", head_branch = "develop") =>
          Effect.gen(function* () {
            const iniciado = Option.getOrThrow(
              yield* workflows.deliver({
                hookId: decodeURIComponent(hookId!),
                token: token!,
                request: {
                  method: "POST",
                  headers: { "x-github-event": evento, "x-github-delivery": `${++entrega}` },
                  query: "",
                  body: JSON.stringify({
                    action,
                    repository: { full_name: repo },
                    workflow_run: { head_branch },
                  }),
                },
              }),
            );
            const visto = yield* workflows.waitFor(iniciado.runId, ({ status }) =>
              ["completed", "skipped", "paused"].includes(status),
            );
            return visto.status;
          });

        github([], "MERGED", false, true);
        assert.equal(yield* avisar("ping", "closed"), "skipped");
        assert.equal(yield* avisar("pull_request", "closed", "outro/repo"), "skipped");
        assert.deepStrictEqual((yield* workflows.get(run!.runId)).run.tags, ["Aguardando merge"]);

        assert.equal(yield* avisar("pull_request", "closed"), "completed");
        yield* comEtiqueta(run!.runId, "Publicando em homologação");
        // Rodar de novo uma publicação que falhou aparece na hora, e não depois da pausa de um minuto.
        github([]);
        yield* comEtiqueta(run!.runId, "Falha na publicação");
        const falhou = yield* Clock.currentTimeMillis;
        github([], "MERGED", false, true);
        assert.equal(yield* avisar("workflow_run", "in_progress"), "skipped");
        yield* comEtiqueta(run!.runId, "Publicando em homologação");
        assert.isBelow((yield* Clock.currentTimeMillis) - falhou, 45_000);
        github(["h1"]);
        yield* avisar("workflow_run", "completed");
        yield* workflows.waitFor(run!.runId, (visto) => visto.status === "completed");
        assert.equal(quadro.coluna, "Em teste");
        assert.deepStrictEqual(quadro.movimentos, ["Em desenvolvimento", "Em teste"]);
      }),
    );
  },
);

it.effect("arrastar o cartão no Mind Code publica em produção sem esperar o vigia", () => {
  const { arrastar, quadro, github, envios, rodar, ciclo } = cenario([{ output: pronto }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      const workflows = yield* Workflows.Workflows;
      const [homologacao] = yield* acompanhamentos;
      github([], "MERGED", false, true);
      yield* ciclo;
      yield* comEtiqueta(homologacao!.runId, "Publicando em homologação");
      github(["h1"]);
      yield* workflows.waitFor(homologacao!.runId, ({ status }) => status === "completed");
      assert.equal(quadro.coluna, "Em teste");

      yield* arrastar("Para produção");
      yield* workflows.watch.pipe(
        Stream.filter(() => envios().length > 0),
        Stream.runHead,
      );
      const vigias = (yield* workflows.list()).filter((run) => run.workflow === "esteira-vigia");
      assert.lengthOf(vigias, 2);
    }),
  );
});

it.effect("a publicação que falha avisa com o endereço e segue quando dá certo", () => {
  const { quadro, github, rodar, ciclo } = cenario([{ output: pronto }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      const [run] = yield* acompanhamentos;
      github([]);
      yield* ciclo;
      yield* comEtiqueta(run!.runId, "Falha na publicação");
      assert.lengthOf(
        quadro.comentarios.filter(({ corpo }) => corpo.includes("/actions/runs/7")),
        1,
      );
      github(["h1"]);
      yield* (yield* Workflows.Workflows).waitFor(
        run!.runId,
        (visto) => visto.status === "completed",
      );
      assert.equal(quadro.coluna, "Em teste");
    }),
  );
});

it.effect("a publicação que perde a conexão roda de novo sozinha", () => {
  const { quadro, github, repeticoes, rodar, ciclo } = cenario([{ output: pronto }]);
  const log = "ssh: connect to host *** port 22: Connection timed out";
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      const [run] = yield* acompanhamentos;
      github([], "MERGED", false, false, { log, recuperaEm: 2 });
      yield* ciclo;
      yield* (yield* Workflows.Workflows).waitFor(
        run!.runId,
        ({ status }) => status === "completed",
      );
      assert.equal(quadro.coluna, "Em teste");
      assert.equal(repeticoes(), 2);
      assert.isFalse(quadro.comentarios.some(({ corpo }) => corpo.includes("falhou")));
    }),
  );
});

it.effect("para de repetir e chama uma pessoa quando a conexão não volta", () => {
  const { quadro, github, repeticoes, rodar, ciclo } = cenario([{ output: pronto }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      const [run] = yield* acompanhamentos;
      github([], "MERGED", false, false, { log: "connect ETIMEDOUT" });
      yield* ciclo;
      yield* comEtiqueta(run!.runId, "Falha na publicação");
      assert.equal(repeticoes(), 3);
      assert.equal(quadro.coluna, "Em desenvolvimento");
      assert.lengthOf(
        quadro.comentarios.filter(({ corpo }) => corpo.includes("não respondeu em 4 tentativas")),
        1,
      );
    }),
  );
});

it.effect("o erro de código volta ao Max Code com o log, até o limite de correções", () => {
  const { quadro, github, repeticoes, rodar, ciclo } = cenario([
    { output: pronto },
    { output: pronto },
    { output: pronto },
  ]);
  const log = "src/cadastro.ts(4,2): error TS2304: Cannot find name 'telefone'.";
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      const workflows = yield* Workflows.Workflows;
      for (const rodada of [1, 2]) {
        const run = (yield* acompanhamentos).find(({ endedAt }) => endedAt === null);
        github([], "MERGED", false, false, { log });
        yield* ciclo;
        yield* workflows.waitFor(run!.runId, ({ endedAt }) => endedAt !== null);
        assert.equal(quadro.coluna, "A fazer");
        github([], "OPEN");
        yield* ciclo;
        assert.include(quadro.turnos[rodada]!.brief, log);
      }
      const terceira = (yield* acompanhamentos).find(({ endedAt }) => endedAt === null);
      github([], "MERGED", false, false, { log });
      yield* ciclo;
      yield* comEtiqueta(terceira!.runId, "Falha na publicação");
      assert.equal(quadro.coluna, "Em desenvolvimento");
      assert.equal(repeticoes(), 0);
      assert.lengthOf(
        quadro.comentarios.filter(({ corpo }) => corpo.includes("precisa de uma pessoa")),
        1,
      );
    }),
  );
});

it.effect("devolver o cartão antes do merge encerra o acompanhamento da rodada", () => {
  const { quadro, rodar, ciclo } = cenario([{ output: pronto }, { output: duvida }]);
  return rodar(
    Effect.gen(function* () {
      yield* ciclo;
      const [run] = yield* acompanhamentos;
      quadro.coluna = "A fazer";
      yield* ciclo;
      yield* (yield* Workflows.Workflows).waitFor(
        run!.runId,
        (visto) => visto.status === "cancelled",
      );
    }),
  );
});
