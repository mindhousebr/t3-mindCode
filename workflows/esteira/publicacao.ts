// oxlint-disable-next-line effecttsgo/node-builtin-import -- um arquivo de workflow não recebe o ChildProcess do Effect.
import * as NodeChildProcess from "node:child_process";

import type { Projeto, Publicacao } from "./regras.ts";

const gh = (comando: ReadonlyArray<string>, args: ReadonlyArray<string>): Promise<any> =>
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
        // Um merge sem nada a levar responde vazio.
        if (saida.trim() === "") return resolve(null);
        try {
          resolve(JSON.parse(saida));
        } catch {
          reject(new Error("O GitHub devolveu uma resposta que não é JSON."));
        }
      },
    );
  });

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

/**
 * Se a última publicação que deu certo contém o commit. Levar homologação para produção com
 * squash troca os commits, e então a resposta fica sendo não.
 */
export const publicado = async (
  comando: ReadonlyArray<string>,
  projeto: Pick<Projeto, "repo">,
  commit: string,
  publicacao: Publicacao,
): Promise<boolean> => {
  const busca = new URLSearchParams({
    branch: publicacao.branch,
    status: "success",
    per_page: "30",
  });
  const { workflow_runs: execucoes } = await gh(comando, [
    "api",
    `repos/${projeto.repo}/actions/workflows/${encodeURIComponent(publicacao.workflow)}/runs?${busca}`,
  ]);
  // Uma execução verde de pull request, com a mesma branch, só testou: não publicou.
  const publicada = execucoes?.find(
    (execucao: { event: string; conclusion: string }) =>
      execucao.conclusion === "success" && ["push", "workflow_dispatch"].includes(execucao.event),
  )?.head_sha;
  if (typeof publicada !== "string") return false;
  return contem(comando, projeto, publicada, commit);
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
  };
};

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
