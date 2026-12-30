export type Complexidade = "simples" | "média" | "alta";
export type Ambiente = "homologacao" | "producao";
export type Estado =
  | "executando"
  | "pr"
  | "homologacao"
  | "producao"
  | "parado"
  | "cancelado"
  | "concluido";

export interface Publicacao {
  readonly branch: string;
  /** Arquivo do workflow do GitHub Actions que publica o ambiente. */
  readonly workflow: string;
  readonly url: string;
}
export interface Projeto {
  readonly nome: string;
  readonly pasta: string;
  /** Id do projeto no Kanban. Sem ele, vale o quadro vinculado ao projeto no Mind Code. */
  readonly quadro?: string;
  readonly repo: string;
  readonly homologacao: Publicacao;
  readonly producao: Publicacao;
}
export interface Perfil {
  readonly modelo?: { readonly instanceId: string; readonly model: string };
  readonly subagentes: boolean;
}
export interface Config {
  readonly usuario: string;
  readonly autorizados: ReadonlyArray<string>;
  readonly limiteTotal: number;
  readonly limitePorProjeto: number;
  readonly maximoDeTurnos: number;
  readonly tempoMaximo: string;
  /** Comando do GitHub CLI, com argumentos fixos se houver. */
  readonly gh: ReadonlyArray<string>;
  readonly colunas: {
    readonly aFazer: string;
    readonly emDesenvolvimento: string;
    readonly emTeste: string;
    readonly paraProducao: string;
    readonly validarEmProducao: string;
    readonly concluido: string;
  };
  readonly perfis: Readonly<Record<Complexidade, Perfil>>;
  readonly projetos: ReadonlyArray<Projeto>;
}
export interface Cartao {
  readonly autor: string | null;
  readonly responsaveis: ReadonlyArray<string>;
  readonly coluna: string;
}
export interface Comentario {
  readonly autor: string | null;
  readonly corpo: string;
  readonly em: string;
}
export interface Entrega {
  readonly prUrl: string;
  readonly resumo: string;
  readonly passosQA: ReadonlyArray<string>;
  readonly resultadoEsperado: string;
  readonly testesExecutados: ReadonlyArray<string>;
}

const normal = (texto: string) =>
  texto.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
export const igual = (a: string, b: string) => normal(a) === normal(b);

const COLUNAS: Config["colunas"] = {
  aFazer: "A fazer",
  emDesenvolvimento: "Em desenvolvimento",
  emTeste: "Em teste",
  paraProducao: "Para produção",
  validarEmProducao: "Validar em produção",
  concluido: "Concluído",
};
const COMPLEXIDADES = ["simples", "média", "alta"] as const;

const falha = (motivo: string): never => {
  throw new Error(`Configuração da esteira: ${motivo}`);
};
const texto = (valor: unknown, campo: string): string =>
  typeof valor === "string" && valor.trim() !== "" ? valor.trim() : falha(`falta ${campo}.`);
const inteiro = (valor: unknown, padrao: number, campo: string): number =>
  valor === undefined
    ? padrao
    : Number.isInteger(valor) && (valor as number) >= 1
      ? (valor as number)
      : falha(`${campo} precisa ser um número inteiro a partir de 1.`);

const lerPublicacao = (valor: any, campo: string): Publicacao => ({
  branch: texto(valor?.branch, `${campo}.branch`),
  workflow: texto(valor?.workflow, `${campo}.workflow`),
  url: texto(valor?.url, `${campo}.url`),
});

export const lerConfig = (valor: any): Config => {
  const usuario = texto(valor?.usuario, "usuario");
  const autorizados: ReadonlyArray<string> = Array.isArray(valor.autorizados)
    ? valor.autorizados.map((nome: unknown) => texto(nome, "um nome em autorizados"))
    : [];
  if (autorizados.length === 0) falha("autorizados precisa ter ao menos um nome.");
  if (autorizados.some((nome) => igual(nome, usuario))) {
    falha("autorizados não pode incluir o próprio usuário da esteira.");
  }
  const projetos: ReadonlyArray<Projeto> = (valor.projetos ?? []).map((projeto: any) => {
    const nome = texto(projeto?.nome, "o nome de um projeto");
    const lido = {
      nome,
      pasta: texto(projeto.pasta, `pasta de ${nome}`),
      ...(projeto.quadro === undefined
        ? {}
        : { quadro: texto(projeto.quadro, `quadro de ${nome}`) }),
      repo: texto(projeto.repo, `repo de ${nome}`),
      homologacao: lerPublicacao(projeto.homologacao, `homologacao de ${nome}`),
      producao: lerPublicacao(projeto.producao, `producao de ${nome}`),
    };
    if (!/^[\w.-]+\/[\w.-]+$/u.test(lido.repo)) falha(`repo de ${nome} precisa ser dono/nome.`);
    if (
      lido.homologacao.branch === lido.producao.branch &&
      lido.homologacao.workflow === lido.producao.workflow
    ) {
      falha(`homologação e produção de ${nome} apontam para a mesma publicação.`);
    }
    return lido;
  });
  if (new Set(projetos.map(({ pasta }) => pasta)).size !== projetos.length) {
    falha("há um projeto repetido.");
  }
  const perfil = (complexidade: Complexidade): Perfil => {
    const lido = valor.perfis?.[complexidade];
    return {
      subagentes: lido?.subagentes === true,
      ...(lido?.modelo === undefined
        ? {}
        : {
            modelo: {
              instanceId: texto(lido.modelo.instanceId, `modelo.instanceId de ${complexidade}`),
              model: texto(lido.modelo.model, `modelo.model de ${complexidade}`),
            },
          }),
    };
  };
  return {
    usuario,
    autorizados,
    limiteTotal: inteiro(valor.limiteTotal, 2, "limiteTotal"),
    limitePorProjeto: inteiro(valor.limitePorProjeto, 1, "limitePorProjeto"),
    maximoDeTurnos: inteiro(valor.maximoDeTurnos, 5, "maximoDeTurnos"),
    tempoMaximo: valor.tempoMaximo ?? "3 hours",
    gh: valor.gh ?? ["gh"],
    colunas: { ...COLUNAS, ...valor.colunas },
    perfis: { simples: perfil("simples"), média: perfil("média"), alta: perfil("alta") },
    projetos,
  };
};

/** Se o cartão é do quadro do projeto. Uma issue do GitHub, no mesmo projeto, não entra. */
export const doQuadro = (
  cartao: { readonly tracker: string; readonly scope: string },
  { quadro }: Pick<Projeto, "quadro">,
) => (quadro === undefined ? cartao.tracker === "kanban" : cartao.scope === quadro);

/**
 * Junta o que foi configurado em cada projeto do Mind Code. O ajuste do app vence o do arquivo para o
 * mesmo repositório, inclusive desligado, e mantém a pasta, que identifica as execuções em andamento.
 */
export const comProjetosDoApp = (
  valor: any,
  ajustes: any,
): { readonly valor: any; readonly avisos: ReadonlyArray<string> } => {
  const avisos: Array<string> = [];
  const projetos: Array<any> = [...(valor?.projetos ?? [])];
  for (const [id, { delivery } = {} as any] of Object.entries<any>(
    ajustes?.projectSettingsOverrides ?? {},
  )) {
    if (delivery === undefined || delivery === null) continue;
    const repo = String(delivery.repository ?? "");
    const lugar = projetos.findIndex((projeto) => igual(String(projeto?.repo ?? ""), repo));
    const anterior = lugar < 0 ? undefined : projetos.splice(lugar, 1)[0];
    if (delivery.enabled !== true) continue;
    const projeto = {
      nome: repo.split("/").at(-1),
      pasta: id,
      ...anterior,
      repo,
      homologacao: delivery.homologation,
      producao: delivery.production,
    };
    try {
      // Um projeto incompleto não pode parar os outros.
      lerConfig({ ...valor, projetos: [projeto] });
      projetos.push(projeto);
    } catch (erro) {
      avisos.push(`${repo || id}: ${erro instanceof Error ? erro.message : String(erro)}`);
    }
  }
  return { valor: { ...valor, projetos }, avisos };
};

export const elegivel = (
  cartao: Cartao,
  config: Config,
): { readonly ok: true } | { readonly ok: false; readonly motivo: string } => {
  const nao = (motivo: string) => ({ ok: false, motivo }) as const;
  if (!cartao.responsaveis.some((nome) => igual(nome, config.usuario))) {
    return nao(`O responsável não é ${config.usuario}.`);
  }
  if (!igual(cartao.coluna, config.colunas.aFazer)) return nao(`Está na coluna ${cartao.coluna}.`);
  const { autor } = cartao;
  if (autor === null) return nao("O autor do cartão é desconhecido.");
  if (!config.autorizados.some((nome) => igual(nome, autor))) {
    return nao(`${autor} não está entre os autorizados.`);
  }
  return { ok: true };
};

export const chaveDaRodada = (projeto: string, cartao: string, rodada: number) =>
  `${projeto}#${cartao}/${rodada}`;

export const lerFicha = (corpo: string) => {
  const secao = /^##\s*Ficha do Max Code[^\n]*\n([\s\S]*?)(?=^#{1,2}\s|(?![\s\S]))/imu.exec(
    corpo,
  )?.[1];
  const dita = /^[\s>*_-]*Complexidade[\s*_]*:[\s*_`]*(\p{L}+)/imu.exec(secao ?? "")?.[1] ?? "";
  return {
    presente: secao !== undefined,
    complexidade: COMPLEXIDADES.find((nome) => igual(nome, dita)) ?? ("média" as Complexidade),
  };
};

export const perfilDe = (complexidade: Complexidade, config: Config) => config.perfis[complexidade];

const preenchidos = (itens: ReadonlyArray<string>) =>
  itens.map((item) => item.trim()).filter((item) => item !== "");

/** O que falta para a entrega poder ir ao QA, ou nulo. */
export const problemaDaEntrega = (entrega: Entrega, projeto: Pick<Projeto, "repo">) => {
  const pr = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+$/u.exec(entrega.prUrl)?.[1];
  if (pr?.toLowerCase() !== projeto.repo.toLowerCase()) {
    return `O link do PR não é de ${projeto.repo}.`;
  }
  if (entrega.resumo.trim() === "") return "Falta o resumo do que mudou.";
  if (preenchidos(entrega.passosQA).length === 0) return "Falta ao menos um passo para o QA.";
  if (entrega.resultadoEsperado.trim() === "") return "Falta o resultado esperado.";
  if (preenchidos(entrega.testesExecutados).length === 0) {
    return "Falta dizer quais testes foram executados.";
  }
  return null;
};

const NOME_AMBIENTE = { homologacao: "homologação", producao: "produção" } as const;

/** Marca visível que identifica o comentário, para não repeti-lo depois de uma falha. */
export const assinatura = (rodada: number, assunto: string) =>
  `Max Code · rodada ${rodada} · ${assunto}`;

const LIMITE_DO_COMENTARIO = 8000;

/** O texto com a assinatura no fim, cortado para caber no Kanban. */
export const assinar = (corpo: string, marca: string) => {
  const texto = corpo.trimEnd().endsWith(marca)
    ? corpo.trimEnd().slice(0, -marca.length).trimEnd()
    : corpo.trimEnd();
  const espaco = LIMITE_DO_COMENTARIO - marca.length - 2;
  return `${texto.length > espaco ? `${texto.slice(0, espaco - 1)}…` : texto}\n\n${marca}`;
};

export const roteiroQA = (
  entrega: Entrega,
  projeto: Pick<Projeto, Ambiente>,
  ambiente: Ambiente,
  rodada: number,
) =>
  [
    `**Pronto para testar em ${NOME_AMBIENTE[ambiente]}**`,
    `**O que mudou**\n${entrega.resumo.trim()}`,
    `**O que testar**\n${preenchidos(entrega.passosQA)
      .map((passo, indice) => `${indice + 1}. ${passo}`)
      .join("\n")}`,
    `**Resultado esperado**\n${entrega.resultadoEsperado.trim()}`,
    `**O que já foi testado**\n${preenchidos(entrega.testesExecutados)
      .map((teste) => `- ${teste}`)
      .join("\n")}`,
    `**Onde testar**\n${projeto[ambiente].url}`,
    ambiente === "homologacao"
      ? "Se passou, mova para **Para produção**: a publicação sai sozinha e o cartão volta para você validar. Se não passou, comente o motivo e volte o cartão para A fazer."
      : "Se passou, mova para Concluído. Se não passou, comente o motivo, marque como urgente e volte o cartão para A fazer.",
    assinatura(rodada, ambiente),
  ].join("\n\n");

const ditoDesde = (
  comentarios: ReadonlyArray<Comentario>,
  marcos: ReadonlyArray<Comentario>,
  config: Config,
) => {
  if (marcos.length === 0) return [];
  const inicio = Math.min(...marcos.map(({ em }) => Date.parse(em)));
  return comentarios
    .filter(
      ({ autor, corpo, em }) =>
        autor !== null &&
        !igual(autor, config.usuario) &&
        !corpo.includes("Max Code · rodada ") &&
        Date.parse(em) > inicio,
    )
    .sort((a, b) => Date.parse(a.em) - Date.parse(b.em));
};

const roteirosDa = (comentarios: ReadonlyArray<Comentario>, rodada: number) =>
  comentarios.filter(({ corpo }) =>
    (["homologacao", "producao"] as const).some((ambiente) =>
      corpo.trimEnd().endsWith(assinatura(rodada, ambiente)),
    ),
  );

/** O QA já aprovou o cartão em homologação. */
export const aprovadoPeloQA = (coluna: string, { colunas }: Config) =>
  [colunas.paraProducao, colunas.validarEmProducao, colunas.concluido].some((nome) =>
    igual(coluna, nome),
  );

export const motivoDaDevolucao = (
  comentarios: ReadonlyArray<Comentario>,
  rodada: number,
  config: Config,
) => {
  const roteiros = roteirosDa(comentarios, rodada);
  // Uma rodada que parou antes do QA não tem roteiro: vale tudo que foi dito desde o início dela.
  const marcos =
    roteiros.length > 0
      ? roteiros
      : comentarios.filter(({ corpo }) => corpo.includes(assinatura(rodada, "")));
  return ditoDesde(comentarios, marcos, config)
    .map(({ autor, corpo }) => `${autor}: ${corpo.trim()}`)
    .join("\n\n");
};

export interface Diagnostico {
  /** `rodando` quando alguém já mandou publicar de novo. */
  readonly causa: "conexao" | "servidor" | "codigo" | "desconhecida" | "rodando";
  readonly trecho: string;
}

const CONEXAO =
  /connection (timed out|reset|refused|closed)|operation timed out|network is unreachable|no route to host|broken pipe|could not resolve host|temporary failure in name resolution|tls handshake timeout|kex_exchange_identification|\b(ETIMEDOUT|ECONNRESET|EAI_AGAIN|ENOTFOUND)\b|(50[234]) (bad gateway|service unavailable|gateway time-?out)/i;
const SERVIDOR =
  /permission denied|host key verification failed|no space left on device|authentication failed|\b(401|403)\b.*(unauthorized|forbidden)/i;

/** O que vem antes do primeiro erro do log diz a causa; depois dele só há limpeza. */
export const diagnostico = (log: string): Diagnostico => {
  const linhas = log.split("\n").map((linha) =>
    linha
      .replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /, "")
      .replace(/\u001b\[[\d;]*m/g, "")
      .trimEnd(),
  );
  const erro = linhas.findIndex((linha) => linha.startsWith("##[error]"));
  if (erro === -1) return { causa: "desconhecida", trecho: "" };
  const ate = linhas.slice(0, erro + 1).filter((linha) => linha !== "");
  const trecho = ate.slice(-40).join("\n").slice(-4000);
  // Um teste que falha pode citar conexão lá atrás: só o fim do passo conta.
  const fim = ate.slice(-4).join("\n");
  return {
    causa: CONEXAO.test(fim) ? "conexao" : SERVIDOR.test(fim) ? "servidor" : "codigo",
    trecho,
  };
};

/** Quantas vezes uma publicação roda ao todo, contando a primeira. */
export const TENTATIVAS_DE_PUBLICAR = 4;
/** Quantas rodadas seguidas o Max Code abre sozinho para corrigir uma publicação. */
export const CORRECOES_SEGUIDAS = 2;

export interface Situacao {
  readonly coluna: string;
  readonly pr: "aberto" | "integrado" | "fechado";
  readonly homologacao: boolean;
  /** O commit já está na branch de produção. */
  readonly enviado: boolean;
  readonly producao: boolean;
  /** A última publicação em produção com o commit não deu certo. */
  readonly falhou: boolean;
}
export type Passo =
  | "nada"
  | "nova-rodada"
  | "liberar"
  | "chamar-qa"
  | "avisar-pr-fechado"
  | "avisar-sem-homologacao"
  | "publicar"
  | "avisar-falha-producao"
  | "validar-producao"
  | "concluir";

/** O que o vigia faz com um cartão que já teve uma rodada. */
export const proximoPasso = (estado: Estado, situacao: Situacao, config: Config): Passo => {
  const { colunas } = config;
  const em = (coluna: string) => igual(situacao.coluna, coluna);
  if (estado === "executando") return "nada";
  if (estado === "cancelado") return em(colunas.aFazer) ? "nada" : "liberar";
  if (em(colunas.aFazer)) return "nova-rodada";
  if (estado === "concluido") return "nada";
  if (em(colunas.concluido)) return "concluir";
  // A coluna de destino também conta: o cartão pode ter andado sem o roteiro ter saído.
  if (estado === "pr" && (em(colunas.emDesenvolvimento) || em(colunas.emTeste))) {
    if (situacao.pr === "fechado") return "avisar-pr-fechado";
    return situacao.pr === "integrado" && situacao.homologacao ? "chamar-qa" : "nada";
  }
  if (estado !== "homologacao") return "nada";
  if (em(colunas.emTeste)) return situacao.producao ? "avisar-sem-homologacao" : "nada";
  if (situacao.producao && (em(colunas.paraProducao) || em(colunas.validarEmProducao))) {
    return "validar-producao";
  }
  if (!em(colunas.paraProducao)) return "nada";
  if (!situacao.enviado) return "publicar";
  return situacao.falhou ? "avisar-falha-producao" : "nada";
};
