// oxlint-disable-next-line effecttsgo/node-builtin-import -- um arquivo de workflow não recebe o ChildProcess do Effect.
import * as NodeChildProcess from "node:child_process";

import { diagnostico, type Diagnostico, type Projeto, type Publicacao } from "./regras.ts";

const ghTexto = (comando: ReadonlyArray<string>, args: ReadonlyArray<string>): Promise<string> =>
  new Promise((resolve, reject) => {
    const [programa, ...fixos] = comando;
    NodeChildProcess.execFile(
      programa!,
      [...fixos, ...args],
      { timeout: 30_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (erro, saida, detalhe) => {
        if (erro)
          return reject(
            new Error(`O GitHub não respondeu: ${detalhe.trim().slice(0, 300) || erro.message}`),
          );
        resolve(saida);
      },
    );
  });

const gh = async (comando: ReadonlyArray<string>, args: ReadonlyArray<string>): Promise<any> => {
  const saida = await ghTexto(comando, args);
  // Um merge sem nada a levar responde vazio.
  if (saida.trim() === "") return null;
  try {
    return JSON.parse(saida);
  } catch {
    throw new Error("O GitHub devolveu uma resposta que não é JSON.");
  }
};

export interface SituacaoDoPr {
  readonly estado: "aberto" | "integrado" | "fechado";
  readonly base: string;
  readonly commit: string | null;
}

export const lerPr = async (comando: ReadonlyArray<string>, url: string): Promise<SituacaoDoPr> => {
  const pr = await gh(comando, ["pr", "view", url, "--json", "state,baseRefName,mergeCommit"]);
  const estados = { OPEN: "aberto", MERGED: "integrado", CLOSED: "fechado" } as const;
  const estado = estados[pr.state as keyof typeof estados];
  if (estado === undefined) throw new Error(`Situação de PR desconhecida: ${pr.state}`);
  return { estado, base: pr.baseRefName, commit: pr.mergeCommit?.oid ?? null };
};

/** Se `ponta`, uma branch ou um commit, contém o commit. */
export const contem = async (
  comando: ReadonlyArray<string>,
  projeto: Pick<Projeto, "repo">,
  ponta: string,
  commit: string,
): Promise<boolean> => {
  const { status } = await gh(comando, [
    "api",
    `repos/${projeto.repo}/compare/${commit}...${ponta}`,
  ]);
  return status === "ahead" || status === "identical";
};

/** Se a última publicação do ambiente, com o commit, terminou sem dar certo. */
export const publicacaoFalhou = async (
  comando: ReadonlyArray<string>,
  projeto: Pick<Projeto, "repo">,
  commit: string,
  publicacao: Publicacao,
): Promise<boolean> => {
  const busca = new URLSearchParams({ branch: publicacao.branch, per_page: "10" });
  const { workflow_runs: execucoes } = await gh(comando, [
    "api",
    `repos/${projeto.repo}/actions/workflows/${encodeURIComponent(publicacao.workflow)}/runs?${busca}`,
  ]);
  const ultima = execucoes?.find((execucao: { event: string }) =>
    ["push", "workflow_dispatch"].includes(execucao.event),
  );
  return (
    typeof ultima?.conclusion === "string" &&
    ultima.conclusion !== "success" &&
    (await contem(comando, projeto, ultima.head_sha, commit))
  );
};

export interface Andamento {
  /** `sem-execucao` quando nenhuma publicação do ambiente traz o commit ainda. */
  readonly estado: "publicada" | "publicando" | "falhou" | "sem-execucao";
  readonly url: string | null;
  /** O número da execução que falhou, para ler o erro e rodar de novo. */
  readonly execucao?: number;
}

/** Em que pé está a publicação do commit no ambiente, com uma leitura só das execuções. */
export const andamentoDaPublicacao = async (
  comando: ReadonlyArray<string>,
  projeto: Pick<Projeto, "repo">,
  commit: string,
  publicacao: Publicacao,
): Promise<Andamento> => {
  const busca = new URLSearchParams({ branch: publicacao.branch, per_page: "30" });
  const { workflow_runs: execucoes } = await gh(comando, [
    "api",
    `repos/${projeto.repo}/actions/workflows/${encodeURIComponent(publicacao.workflow)}/runs?${busca}`,
  ]);
  const publicacoes: ReadonlyArray<{
    id?: number;
    head_sha: string;
    conclusion: string | null;
    html_url?: string;
  }> = (execucoes ?? []).filter((execucao: { event: string }) =>
    ["push", "workflow_dispatch"].includes(execucao.event),
  );
  const certa = publicacoes.find(({ conclusion }) => conclusion === "success");
  if (certa !== undefined && (await contem(comando, projeto, certa.head_sha, commit))) {
    return { estado: "publicada", url: certa.html_url ?? null };
  }
  const ultima = publicacoes[0];
  if (ultima === undefined || !(await contem(comando, projeto, ultima.head_sha, commit))) {
    return { estado: "sem-execucao", url: null };
  }
  return {
    estado: ultima.conclusion === null ? "publicando" : "falhou",
    url: ultima.html_url ?? null,
    ...(ultima.id === undefined ? {} : { execucao: ultima.id }),
  };
};

/** Por que a execução falhou, pelo fim do log do primeiro trabalho que deu errado. */
export const diagnosticar = async (
  comando: ReadonlyArray<string>,
  projeto: Pick<Projeto, "repo">,
  execucao: number,
): Promise<Diagnostico & { readonly tentativa: number }> => {
  const base = `repos/${projeto.repo}/actions`;
  const run = await gh(comando, ["api", `${base}/runs/${execucao}`]);
  const tentativa = run.run_attempt ?? 1;
  if (run.status !== "completed") return { causa: "rodando", trecho: "", tentativa };
  if (run.conclusion !== "failure") return { causa: "desconhecida", trecho: "", tentativa };
  const { jobs } = await gh(comando, ["api", `${base}/runs/${execucao}/jobs?filter=latest`]);
  const falho = (jobs ?? []).find((job: { conclusion: string }) => job.conclusion === "failure");
  if (falho === undefined) return { causa: "desconhecida", trecho: "", tentativa };
  const log = await ghTexto(comando, ["api", `${base}/jobs/${falho.id}/logs`]);
  return { ...diagnostico(log), tentativa };
};

/** Repete só o que falhou, no mesmo commit. Outro cartão pode ter pedido antes. */
export const rodarDeNovo = async (
  comando: ReadonlyArray<string>,
  projeto: Pick<Projeto, "repo">,
  execucao: number,
): Promise<void> => {
  try {
    await ghTexto(comando, [
      "api",
      "-X",
      "POST",
      `repos/${projeto.repo}/actions/runs/${execucao}/rerun-failed-jobs`,
    ]);
  } catch (erro) {
    if (!String(erro).includes("already running")) throw erro;
  }
};

/**
 * Se a última publicação que deu certo contém o commit. Levar homologação para produção com
 * squash troca os commits, e então a resposta fica sendo não. Lê a mesma lista de quem acompanha:
 * filtrar por situação no GitHub mostra com atraso o que acabou de terminar.
 */
export const publicado = async (
  comando: ReadonlyArray<string>,
  projeto: Pick<Projeto, "repo">,
  commit: string,
  publicacao: Publicacao,
): Promise<boolean> =>
  (await andamentoDaPublicacao(comando, projeto, commit, publicacao)).estado === "publicada";

/** Leva o commit, com tudo que veio antes dele, para a branch de produção. */
export const enviarParaProducao = async (
  comando: ReadonlyArray<string>,
  projeto: Projeto,
  commit: string,
  mensagem: string,
): Promise<"enviado" | "conflito"> => {
  try {
    await gh(comando, [
      "api",
      "-X",
      "POST",
      `repos/${projeto.repo}/merges`,
      "-f",
      `base=${projeto.producao.branch}`,
      "-f",
      `head=${commit}`,
      "-f",
      `commit_message=${mensagem}`,
    ]);
    return "enviado";
  } catch (erro) {
    if (String(erro).includes("HTTP 409")) return "conflito";
    throw erro;
  }
};
