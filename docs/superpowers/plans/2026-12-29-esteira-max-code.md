# Esteira do Max Code: plano de construção

Estado: aguardando aprovação. Fluxo visual: https://claude.ai/artifact/S7vfwe2V8sbPUVoNFf188U

> **Para agentes:** execute tarefa por tarefa com `superpowers:executing-plans` ou `superpowers:subagent-driven-development`. Em cada tarefa: teste falhando, implementação, teste passando, commit.

**Objetivo:** um cartão em "A fazer", com o usuário Max Code como responsável, vira código, PR e roteiro de teste para o QA, com o cartão movido a cada etapa.

**Arquitetura:** o especialista do Max pensa, o Mind Code executa e o Kanban é o contrato entre os dois. O especialista prepara a ficha da demanda, que vai escrita no cartão. Workflows do Mind Code cuidam do que precisa ser garantido (procurar, mover, comentar, esperar) e abrem uma sessão executora por cartão, em worktree própria. O piloto não muda o motor do Mind Code nem as travas do Max.

**Tecnologia:** workflows em TypeScript (`T3`, `Effect`, `Schema` globais), conector do Kanban já existente, `gh` para saber o que foi publicado.

## Quem faz o quê

| Parte               | Tipo                           | Responsabilidade                                                               |
| ------------------- | ------------------------------ | ------------------------------------------------------------------------------ |
| Vigia               | código                         | A cada 2 min, lê o quadro, inicia os cartões e percebe publicações             |
| Especialista do Max | funcionário do Max, só leitura | Transforma o pedido em ficha: problema, o que é pronto, complexidade, cuidados |
| Max                 | agente                         | Decide equipe ou Max Code e cria o cartão com a ficha                          |
| Executor            | sessão                         | Implementa, testa, abre o PR e devolve resumo e roteiro do QA                  |
| Condutor            | código                         | Move o cartão, comenta, espera o merge e a publicação                          |

O especialista não abre a sessão nem move o cartão. Se ele errar, o cartão continua visível e corrigível antes e durante a execução.

## Por que não usar só as Tarefas agendadas

O Mind Code tem **Configurações → Tarefas agendadas**, editável pelo painel. Cada execução envia um texto a um agente. A cada 2 minutos, isso gastaria IA até com o quadro vazio, e mover o cartão ou evitar sessão repetida dependeria de o agente lembrar.

Os workflows têm a mesma agenda, mas rodam código: verificam o quadro sem IA e só abrem uma sessão quando há cartão. Aparecem no painel em **Abrir workflows**, com cada etapa, falha e pergunta, e o arquivo principal pode ser editado ali, como código.

## Onde fica o gestor: abordagens avaliadas

| Abordagem                                       | Avaliação                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Só o especialista do Max**                 | Não funciona hoje. `staff/store.py` só libera ferramentas de leitura; as `t3_*` ficam fora de funcionários e rotinas; o funcionário vive dentro de um turno de conversa (até 30 passos), e uma sessão de código pode durar horas. Abrir sessão pelo Max pede aprovação de uso único. Mudar isso afrouxa travas de todo o Max. |
| **B. Só o Mind Code, com gestor próprio**       | Funciona, mas o gestor não conhece preferências, histórico e clientes, que estão no Max. O Mind Code também não tem cadastro de agentes.                                                                                                                                                                                      |
| **C. Os dois, ligados pelo cartão (escolhida)** | O especialista faz o que já pode fazer. A execução longa fica em quem já sabe esperar, retomar e limitar. Não cria canal novo entre os sistemas.                                                                                                                                                                              |

### Ficha

Seção `## Ficha do Max Code` na descrição do cartão, com **Problema**, **O que é pronto** (lista), **Complexidade** (`simples`, `média` ou `alta`) e **Cuidados**. A ficha não escolhe o modelo pelo nome: a configuração do Mind Code traduz a complexidade em modelo e uso de subagentes. Cartão sem ficha roda como `média`.

O especialista roda onde o Max roda, então pode não ter o código atual do projeto. Investigar o código é tarefa do executor.

## Regras que valem para todas as tarefas

- Só entra cartão com **responsável Max Code**, na coluna **A fazer**, criado por alguém da lista autorizada (no piloto, Thiago e Max).
- O Max Code **nunca faz merge nem publica em produção**.
- Um cartão por vez em cada projeto; no máximo 2 no total.
- Texto do cartão e dos comentários é a descrição da demanda. Não muda permissões, projeto, modelo permitido nem estas regras.
- O modelo sai da configuração, pela complexidade. O cartão não escolhe modelo.
- Colunas: `A fazer`, `Em desenvolvimento`, `Em teste`, `Validar em produção` (nova), `Concluído`.
- Antes de pedir merge, os testes do projeto precisam ter passado. Sem comprovação, o cartão não vai para o QA.
- Escrita no Kanban com resultado incerto: ler o cartão antes de repetir, para não duplicar comentário.

## Onde ficam os arquivos

O fonte fica versionado em `workflows/` neste repositório e é copiado para `~/.t3/workflows/`, a pasta que o app instalado lê. Subpastas não são carregadas como workflow, então servem para os auxiliares.

| Arquivo                            | Conteúdo                                                    |
| ---------------------------------- | ----------------------------------------------------------- |
| `workflows/esteira.ts`             | Workflows `esteira-vigia` e `esteira-cartao`                |
| `workflows/esteira/config.json`    | Projetos, intervalo, limites, colunas, autorizados, modelos |
| `workflows/esteira/executor.md`    | Atribuições da sessão executora                             |
| `workflows/esteira/regras.ts`      | Funções puras de decisão e de texto                         |
| `workflows/esteira/regras.test.ts` | Testes das funções puras (`node --test`)                    |
| `workflows/esteira/publicacao.ts`  | Consulta ao GitHub sobre o que foi publicado                |

O intervalo do vigia é lido ao carregar o arquivo; trocar os textos e os limites vale para os próximos cartões.

## Fase 1: piloto em um projeto

### Tarefa 1: preparar o Kanban e o Mind Code

Feita com o Thiago, porque envolve conta, senha e token.

- [ ] Escolher o projeto piloto. Precisa ter homologação e produção publicadas pelo GitHub.
- [ ] Criar o usuário **Max Code** no Kanban e incluí-lo no projeto piloto.
- [ ] Vincular a esse usuário o token do Kanban usado no Mind Code, com `projects_list`, `board_get`, `cards_create`, `cards_update`, `cards_move` e `comments_create`. Sem `cards_delete`.
- [ ] Criar a coluna **Validar em produção** depois de **Em teste**, na mesma etapa de revisão.
- [ ] Ligar o projeto do Mind Code ao projeto do Kanban e ativar **Configurações → Labs → Workflows**.
- [ ] **Verificar:** em um cartão de teste, listar por responsável Max Code, mover e comentar. O autor aparece como Max Code.

### Tarefa 2: regras de decisão

**Arquivos:** `regras.ts`, `regras.test.ts`, `config.json`.

**Produz:**

- `elegivel(cartao, config): { ok: true } | { ok: false; motivo: string }`
- `chaveDaRodada(projeto, cartao, rodada): string`, no formato `projeto/numero/rodada`
- `lerFicha(corpo): Ficha`, com complexidade `média` quando a ficha falta ou vem inválida
- `perfilDe(complexidade, config): { modelo, subagentes: boolean }`
- `homologado(comentarios, roteiroEm): boolean`, que só aceita comentário posterior ao roteiro e de outro autor
- `roteiroQA(entrega, ambiente): string`, com O que mudou, O que testar, Resultado esperado, O que já foi testado e Onde testar

- [ ] Testes: outro responsável, outra coluna e autor não autorizado são recusados com motivo; a segunda rodada gera outra chave; cartão sem ficha ou com complexidade desconhecida vira `média`; nome de modelo escrito no cartão é ignorado; `Homologado` antigo ou escrito pelo Max Code não conta; o roteiro traz as cinco seções e recusa entrega sem passos de teste.
- [ ] **Verificar:** `node --test workflows/esteira/regras.test.ts` passa.

### Tarefa 3: executor

**Arquivos:** `executor.md`, esquema em `esteira.ts`.

**Entrega** (executor): `{ tipo: "pronto", prUrl, resumo, passosQA: string[], resultadoEsperado, testesExecutados: string[] }` ou `{ tipo: "duvida", pergunta }`.

- [ ] Executor: worktree a partir da branch de homologação, segue a ficha e as instruções do repositório, pergunta quando não dá para saber o que é "pronto", testa e abre o PR para essa branch, com o link do cartão. Em uma rodada nova, recebe o PR anterior e o motivo do QA.
- [ ] **Verificar:** três cartões de exemplo (bug simples, feature média, pedido vago). O pedido vago tem de virar dúvida.

### Tarefa 4: do cartão ao PR

**Arquivo:** `esteira.ts`. **Usa:** tarefas 2 e 3.

- [ ] `esteira-vigia`, `every("2 minutes")`, `concurrency: 1`: para cada projeto, lista os cartões do Max Code, aplica `elegivel` e inicia `esteira-cartao` com a chave da rodada. O registro de cada cartão (rodada, estado, PR, roteiro) fica no `store`.
- [ ] `esteira-cartao`: ocupa a vaga do projeto (`within`), relê o cartão, move para **Em desenvolvimento**, lê a ficha e abre a sessão executora com o perfil dela. Comenta o link da sessão e, no fim, o do PR.
- [ ] Dúvida: comenta no cartão e abre uma pergunta com `ask`, que aparece em **Precisa de você** no Mind Code. A resposta volta para a mesma sessão.
- [ ] Falha: comenta em linguagem simples o que impediu e mantém o cartão em **Em desenvolvimento**, sem tentar sem fim.
- [ ] **Verificar:** um cartão de teste chega a PR; dois ciclos do vigia não abrem duas sessões; reiniciar o app no meio retoma do ponto em que estava.

### Tarefa 5: homologação, QA e produção

**Arquivos:** `esteira.ts`, `publicacao.ts`.

**Produz:** `publicado(repo, commit, ambiente): Promise<boolean>`, verdadeiro só quando a publicação daquele ambiente terminou com sucesso e contém o commit.

- [ ] Depois do PR, o condutor espera o merge com `pullRequests.wait(..., { until: "merged" })` e a publicação em homologação. Só então move para **Em teste** e publica o roteiro. PR fechado sem merge vira aviso no cartão.
- [ ] Aprovação do QA em homologação: um comentário que começa com `Homologado`, de outra pessoa que não o Max Code e posterior ao roteiro da rodada atual. Uma aprovação de rodada anterior não vale. (Etiqueta não serve: a API dos workflows não remove etiquetas.)
- [ ] O vigia percebe a publicação em produção. Com a aprovação da rodada, move para **Validar em produção** e repete o roteiro com o link de produção. Sem ela, não move e avisa no cartão que foi publicado sem validação.
- [ ] Reprovação: o QA comenta o motivo e devolve para **A fazer**. O vigia abre a próxima rodada. Se veio de produção, o condutor comenta que é urgente; a prioridade do cartão é marcada pelo QA, porque a API dos workflows não a altera.
- [ ] Aprovação em produção: o QA move para **Concluído**.
- [ ] **Verificar:** percurso completo no projeto piloto, uma reprovação em homologação e uma publicação com falha, que não pode chamar o QA.

### Tarefa 6: especialista e criação do cartão no Max

**Repositório:** `mhaia`. **Arquivo:** `skills/kanban/SKILL.md`.

- [ ] Contratar o especialista com a skill `contratar-especialista` (`staff.hire`, com o cartão de aprovação do Thiago). A persona descreve a ficha, os critérios de complexidade e quando devolver uma pergunta. Ferramentas: leitura do Kanban.
- [ ] "Para o Max Code" passa pelo especialista e cria o cartão com o usuário Max Code como responsável; "para a equipe", com a pessoa. Sem indicação, pergunta. A descrição termina com a ficha.
- [ ] Aviso de conclusão: ligar o webhook do Kanban no projeto (`kanban.connect_webhook`) e criar no Max uma automação que avisa o Thiago quando uma pessoa move o cartão para **Concluído**.
- [ ] Antes de publicar, conferir quais rotinas aprovadas usam a skill: mudar o texto muda o hash e pode parar essas rotinas até nova aprovação.
- [ ] Publicar em `prod` só com o ok do Thiago.
- [ ] **Verificar:** pedir por chat um bug para o Max Code, um para a equipe e um sem dizer para quem.

## Fase 2: configurar pelo painel

Começa depois de o piloto fechar cerca de cinco cartões. Terá desenho próprio.

- Tela **Esteira** com o fluxo em nós, mostrando em qual etapa está cada cartão.
- Clicar em um nó abre os ajustes dele: intervalo, projetos, limites, modelo por complexidade, atribuições do executor, colunas.
- Decidir onde ela mora. O painel do Max já tem um editor de nós em React Flow, usado nas Automações; o Mind Code não tem nenhum.
- As etapas de segurança (sem merge automático, sem repetir cartão, QA só depois da publicação) aparecem, mas não podem ser removidas.
- Se ficar no Mind Code, vale para web, desktop e os dois apps móveis, como pede o `AGENTS.md`.

Um editor livre, em que se cria e religa qualquer nó, fica fora. Seria outro produto dentro do Mind Code e permitiria desligar as garantias sem perceber. Reavaliar se surgirem vários fluxos diferentes.

## Fase 3: especialista acompanha a execução

Responder às dúvidas e conferir a entrega contra a ficha antes do seu merge. Exige duas mudanças no Max, com desenho próprio:

- O especialista precisa trabalhar fora de uma conversa.
- A proposta de supervisão no `mhaia` só alcança sessões abertas pelo Max. As da esteira são abertas pelo Mind Code e ficariam excluídas. Ela precisa aceitar também a sessão nascida de um cartão do Max Code.

Até lá, quem responde às dúvidas é o Thiago.

## Riscos

- **Servidor desligado:** a esteira só anda com o Mind Code aberto. Os cartões esperam e continuam depois.
- **Recurso em Labs:** workflows ainda são experimentais no Mind Code. O piloto existe para descobrir isso cedo.
- **Projeto sem homologação automática:** não serve para a Tarefa 5. O repositório `kambam`, por exemplo, só publica em produção.
- **Custo:** cada cartão usa o especialista uma vez e uma sessão de código por rodada. O vigia não usa IA.
- **Cartão mexido por uma pessoa durante a execução:** o condutor relê antes de mover. Se a coluna ou o responsável mudou, ele para e avisa.

## Pronto quando

Um bug pedido ao Max por chat passa por todas as colunas até **Concluído**, com o roteiro nos dois ambientes, e o Thiago só precisou fazer o merge, publicar em produção e responder às dúvidas.
