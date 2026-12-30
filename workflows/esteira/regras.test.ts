import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";

import {
  assinar,
  assinatura,
  chaveDaRodada,
  comProjetosDoApp,
  diagnostico,
  doQuadro,
  elegivel,
  lerConfig,
  lerFicha,
  motivoDaDevolucao,
  perfilDe,
  problemaDaEntrega,
  proximoPasso,
  roteiroQA,
  type Cartao,
  type Entrega,
} from "./regras.ts";

const { describe, it } = NodeTest;

const projeto = {
  nome: "App",
  pasta: "/home/me/app",
  quadro: "quadro-1",
  repo: "me/app",
  homologacao: { branch: "develop", workflow: "homolog.yml", url: "https://hml.app" },
  producao: { branch: "main", workflow: "prod.yml", url: "https://app" },
};
const config = lerConfig({
  usuario: "maxcode",
  autorizados: ["Administrador Mind", "max"],
  perfis: {
    simples: { modelo: { instanceId: "claudeAgent", model: "leve" }, subagentes: false },
    média: { subagentes: false },
    alta: { modelo: { instanceId: "claudeAgent", model: "forte" }, subagentes: true },
  },
  projetos: [projeto],
});
const cartao = (mudancas: Partial<Cartao> = {}): Cartao => ({
  autor: "Administrador Mind",
  responsaveis: ["maxcode"],
  coluna: "A fazer",
  ...mudancas,
});
const entrega: Entrega = {
  prUrl: "https://github.com/me/app/pull/7",
  resumo: "O telefone agora é opcional.",
  passosQA: ["Cadastrar um cliente sem telefone"],
  resultadoEsperado: "O cliente é salvo.",
  testesExecutados: ["vp test cadastro"],
};
const comentario = (autor: string, corpo: string, em: string) => ({ autor, corpo, em });

describe("comProjetosDoApp", () => {
  const arquivo = { usuario: "maxcode", autorizados: ["max"], projetos: [projeto] };
  const delivery = {
    enabled: true,
    repository: "me/outro",
    homologation: { branch: "dev", workflow: "hml.yml", url: "https://hml.outro" },
    production: { branch: "v2", workflow: "prd.yml", url: "https://outro" },
  };
  const ler = (projectSettingsOverrides: unknown) => {
    const { valor, avisos } = comProjetosDoApp(arquivo, { projectSettingsOverrides });
    return { projetos: lerConfig(valor).projetos, avisos };
  };

  it("acrescenta o projeto configurado no app, pelo id e com o quadro vinculado", () => {
    const { projetos } = ler({ "id-1": { delivery }, "id-2": {}, "id-3": { delivery: null } });
    const novo = projetos[1]!;
    NodeAssert.deepEqual(projetos, [
      projeto,
      {
        nome: "outro",
        pasta: "id-1",
        repo: "me/outro",
        homologacao: delivery.homologation,
        producao: delivery.production,
      },
    ]);
    NodeAssert.equal(doQuadro({ tracker: "kanban", scope: "q" }, novo), true);
    NodeAssert.equal(doQuadro({ tracker: "github", scope: "me/outro" }, novo), false);
    NodeAssert.equal(doQuadro({ tracker: "kanban", scope: "q" }, projeto), false);
  });

  it("o app vence o arquivo, mantendo a pasta das execuções em andamento, e desliga", () => {
    const mesmo = { ...delivery, repository: "Me/App" };
    NodeAssert.deepEqual(ler({ id: { delivery: mesmo } }).projetos, [
      {
        ...projeto,
        repo: "Me/App",
        homologacao: delivery.homologation,
        producao: delivery.production,
      },
    ]);
    NodeAssert.deepEqual(ler({ id: { delivery: { ...mesmo, enabled: false } } }).projetos, []);
  });

  it("um projeto incompleto vira aviso e não para os outros", () => {
    const { projetos, avisos } = ler({
      id: { delivery: { ...delivery, production: { branch: "", workflow: "", url: "" } } },
    });
    NodeAssert.deepEqual(projetos, [projeto]);
    NodeAssert.match(avisos[0]!, /me\/outro.*producao/u);
  });
});

describe("elegivel", () => {
  it("aceita o cartão do Max Code em A fazer, sem diferenciar maiúsculas e acentos", () => {
    NodeAssert.deepEqual(elegivel(cartao(), config), { ok: true });
    NodeAssert.deepEqual(elegivel(cartao({ autor: "MAX", coluna: "a fazer" }), config), {
      ok: true,
    });
  });
  it("recusa com motivo outro responsável, outra coluna e autor não autorizado", () => {
    for (const [mudanca, motivo] of [
      [{ responsaveis: ["ruan"] }, /responsável/],
      [{ coluna: "Em teste" }, /coluna/],
      [{ autor: "Desconhecido" }, /Desconhecido/],
      [{ autor: null }, /autor/],
    ] as const) {
      const resposta = elegivel(cartao(mudanca), config);
      NodeAssert.equal(resposta.ok, false);
      NodeAssert.match(resposta.ok ? "" : resposta.motivo, motivo);
    }
  });
});

it("cada rodada tem a sua chave, sem confundir cartão 1 com cartão 12", () => {
  NodeAssert.equal(chaveDaRodada("me/app", "12", 1), "me/app#12/1");
  NodeAssert.notEqual(chaveDaRodada("me/app", "12", 1), chaveDaRodada("me/app", "12", 2));
  NodeAssert.notEqual(chaveDaRodada("me/app", "1", 21), chaveDaRodada("me/app", "12", 1));
});

describe("lerFicha", () => {
  it("lê a complexidade, com ou sem acento e negrito", () => {
    NodeAssert.equal(lerFicha("## Ficha do Max Code\n**Complexidade:** alta").complexidade, "alta");
    NodeAssert.equal(lerFicha("## Ficha do Max Code\r\nComplexidade: Media").complexidade, "média");
    NodeAssert.equal(
      lerFicha("## Ficha do Max Code\n- **Complexidade**: `simples`").complexidade,
      "simples",
    );
  });
  it("vira média sem ficha, com valor desconhecido ou fora da seção", () => {
    NodeAssert.deepEqual(lerFicha("conserta isso"), { presente: false, complexidade: "média" });
    NodeAssert.equal(lerFicha("## Ficha do Max Code\nComplexidade: absurda").complexidade, "média");
    NodeAssert.equal(lerFicha("Complexidade: alta").complexidade, "média");
    NodeAssert.equal(
      lerFicha("## Ficha do Max Code\nProblema: x\n## Outra\nComplexidade: alta").complexidade,
      "média",
    );
  });
  it("o modelo vem só da configuração", () => {
    const { complexidade } = lerFicha("## Ficha do Max Code\nComplexidade: simples\nModelo: caro");
    NodeAssert.equal(perfilDe(complexidade, config).modelo?.model, "leve");
  });
});

describe("entrega", () => {
  it("aceita a completa e aponta o que falta nas outras", () => {
    NodeAssert.equal(problemaDaEntrega(entrega, projeto), null);
    NodeAssert.match(problemaDaEntrega({ ...entrega, passosQA: [" "] }, projeto)!, /passo/);
    NodeAssert.match(problemaDaEntrega({ ...entrega, testesExecutados: [] }, projeto)!, /teste/);
    NodeAssert.match(
      problemaDaEntrega({ ...entrega, resultadoEsperado: "" }, projeto)!,
      /resultado/,
    );
    for (const prUrl of [
      "https://github.com/outro/app/pull/7",
      "https://github.com/me/app/issues/7",
      "https://exemplo.com/me/app/pull/7",
      "https://github.com/me/app/pull/7; rm",
    ]) {
      NodeAssert.match(problemaDaEntrega({ ...entrega, prUrl }, projeto)!, /PR/);
    }
  });
  it("o roteiro traz as cinco partes e o ambiente certo", () => {
    const texto = roteiroQA(entrega, projeto, "homologacao", 2);
    for (const parte of [
      "O que mudou",
      "O que testar",
      "Resultado esperado",
      "O que já foi testado",
      "Onde testar",
    ]) {
      NodeAssert.ok(texto.includes(parte), parte);
    }
    NodeAssert.ok(texto.includes("https://hml.app"));
    NodeAssert.ok(texto.includes("Para produção"));
    NodeAssert.ok(texto.includes(assinatura(2, "homologacao")));
    const producao = roteiroQA(entrega, projeto, "producao", 2);
    NodeAssert.ok(producao.includes("https://app"));
    NodeAssert.ok(!producao.includes("https://hml.app"));
  });
});

describe("motivoDaDevolucao", () => {
  it("leva ao Max Code só o que foi dito depois do roteiro", () => {
    const roteiro = comentario(
      "maxcode",
      roteiroQA(entrega, projeto, "homologacao", 1),
      "2027-01-02T10:00:00Z",
    );
    NodeAssert.equal(
      motivoDaDevolucao(
        [
          comentario("Ruan", "Ainda trava no celular", "2027-01-02T12:00:00Z"),
          roteiro,
          comentario("Ruan", "antigo", "2027-01-01T12:00:00Z"),
        ],
        1,
        config,
      ),
      "Ruan: Ainda trava no celular",
    );
  });
});

describe("proximoPasso", () => {
  const nada = {
    coluna: "Em desenvolvimento",
    pr: "aberto",
    homologacao: false,
    enviado: false,
    producao: false,
    falhou: false,
  } as const;
  const passo = (estado: Parameters<typeof proximoPasso>[0], mudanca: object) =>
    proximoPasso(estado, { ...nada, ...mudanca }, config);
  it("só chama o QA depois do merge e da publicação", () => {
    NodeAssert.equal(passo("pr", {}), "nada");
    NodeAssert.equal(passo("pr", { pr: "integrado" }), "nada");
    NodeAssert.equal(passo("pr", { homologacao: true }), "nada");
    NodeAssert.equal(passo("pr", { pr: "integrado", homologacao: true }), "chamar-qa");
    NodeAssert.equal(passo("pr", { pr: "fechado" }), "avisar-pr-fechado");
  });
  it("só publica o cartão que o QA pôs em Para produção", () => {
    NodeAssert.equal(passo("homologacao", { coluna: "Em teste" }), "nada");
    NodeAssert.equal(passo("pr", { coluna: "Para produção", pr: "integrado" }), "nada");
    const aprovado = { coluna: "Para produção" };
    NodeAssert.equal(passo("homologacao", aprovado), "publicar");
    const enviado = { ...aprovado, enviado: true };
    NodeAssert.equal(passo("homologacao", enviado), "nada");
    NodeAssert.equal(passo("homologacao", { ...enviado, falhou: true }), "avisar-falha-producao");
    NodeAssert.equal(passo("homologacao", { ...enviado, producao: true }), "validar-producao");
    NodeAssert.equal(
      passo("homologacao", { coluna: "Em teste", enviado: true, producao: true }),
      "avisar-sem-homologacao",
    );
  });
  it("voltar para A fazer abre outra rodada, menos com uma em andamento", () => {
    for (const estado of ["pr", "homologacao", "producao", "parado", "concluido"] as const) {
      NodeAssert.equal(passo(estado, { coluna: "A fazer" }), "nova-rodada");
    }
    NodeAssert.equal(passo("executando", { coluna: "A fazer" }), "nada");
  });
  it("cartão já na coluna de destino ainda recebe o roteiro que faltou", () => {
    const integrado = { coluna: "Em teste", pr: "integrado" };
    NodeAssert.equal(passo("pr", integrado), "nada");
    NodeAssert.equal(passo("pr", { ...integrado, homologacao: true }), "chamar-qa");
    NodeAssert.equal(
      passo("homologacao", { coluna: "Validar em produção", producao: true }),
      "validar-producao",
    );
    NodeAssert.equal(passo("homologacao", { coluna: "Outra", producao: true }), "nada");
    NodeAssert.equal(passo("producao", { coluna: "Concluído" }), "concluir");
  });
  it("cancelado só volta depois de o cartão sair de A fazer", () => {
    NodeAssert.equal(passo("cancelado", { coluna: "A fazer" }), "nada");
    NodeAssert.equal(passo("cancelado", { coluna: "Em desenvolvimento" }), "liberar");
  });
});

it("a devolução sem roteiro leva o que foi dito desde o início da rodada", () => {
  NodeAssert.equal(
    motivoDaDevolucao(
      [
        comentario("Ruan", "Fechei: faltou o CPF", "2027-01-02T12:00:00Z"),
        comentario("maxcode", assinatura(1, "início"), "2027-01-02T10:00:00Z"),
        comentario("Ruan", "antigo", "2027-01-01T12:00:00Z"),
      ],
      1,
      config,
    ),
    "Ruan: Fechei: faltou o CPF",
  );
});

it("o comentário cabe no limite do Kanban e mantém a assinatura", () => {
  const texto = assinar("x".repeat(9000), assinatura(1, "PR"));
  NodeAssert.ok(texto.length <= 8000);
  NodeAssert.ok(texto.endsWith(assinatura(1, "PR")));
  const roteiro = roteiroQA(entrega, projeto, "homologacao", 1);
  NodeAssert.equal(assinar(roteiro, assinatura(1, "homologacao")), roteiro);
});

it("lerConfig recusa configuração que tiraria uma garantia", () => {
  const base = { usuario: "maxcode", autorizados: ["max"], perfis: {}, projetos: [projeto] };
  NodeAssert.throws(() => lerConfig({ ...base, autorizados: [] }), /autorizados/);
  NodeAssert.throws(() => lerConfig({ ...base, autorizados: ["maxcode"] }), /autorizados/);
  NodeAssert.throws(() => lerConfig({ ...base, projetos: [{ ...projeto, repo: "app" }] }), /repo/);
  NodeAssert.throws(
    () => lerConfig({ ...base, projetos: [{ ...projeto, producao: projeto.homologacao }] }),
    /mesma publicação/,
  );
  NodeAssert.throws(() => lerConfig({ ...base, projetos: [projeto, projeto] }), /repetido/);
});

it("separa queda de conexão, problema do servidor e erro de código", () => {
  const causa = (...linhas: Array<string>) =>
    diagnostico(
      [...linhas, "##[error]Process completed with exit code 1.", "Connection reset by peer"]
        .map((linha) => `2026-12-29T20:42:47.1129926Z ${linha}`)
        .join("\n"),
    ).causa;
  NodeAssert.equal(causa("ssh: connect to host *** port 22: Connection timed out"), "conexao");
  NodeAssert.equal(causa("npm error ECONNRESET"), "conexao");
  NodeAssert.equal(causa("root@host: Permission denied (publickey)."), "servidor");
  NodeAssert.equal(causa("tar: write error: No space left on device"), "servidor");
  NodeAssert.equal(causa("src/a.ts(1,2): error TS2304: Cannot find name 'x'."), "codigo");
  // Um teste que fala de conexão no meio do log não faz o erro dele ser de conexão.
  NodeAssert.equal(causa("Connection refused", "a", "b", "c", "1 test failed"), "codigo");
  NodeAssert.equal(diagnostico("sem erro marcado").causa, "desconhecida");
});
