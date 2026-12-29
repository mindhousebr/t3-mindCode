# Conector do Kanban da Mind

Estado: aprovado em 29/12/2026.

## Objetivo

O usuário quer que, no futuro, um agente pegue sozinho uma tarefa do Kanban, saiba a que projeto ela pertence e execute a feature ou a correção. Esta etapa entrega só a conexão que torna isso possível.

**Pronto quando:** com um projeto do Mind Code ligado a um projeto do Kanban, a pessoa vê os cartões em Issues, e um agente naquele projeto consegue listar, ler, mover e comentar um cartão real.

**Fora desta etapa:** execução automática, webhook, quadro visual com arrastar, mudanças no Kanban ou no Max, e apagar cartões.

**Seria um fracasso:** o agente trabalhar no projeto errado, ou uma edição feita aqui apagar conteúdo do cartão.

## Abordagens

- **A. Conector nativo, ao lado de Linear e Jira (escolhida pelo usuário).** A ligação entre projetos é explícita, e a tela e as ferramentas dos agentes são reaproveitadas. Exige mais código.
- **B. MCP do Kanban direto nos agentes.** Quase só configuração, mas o agente deduz o projeto, não há tela, e o token pode permitir apagar.
- **C. O Max como intermediário.** Reaproveita a conexão dele, mas tudo depende do Max no ar.

## Experiência

1. Em **Configurações → Controle de versão e issues**, a pessoa cola um token em **Kanban da Mind**.
2. Liga cada projeto do Mind Code a um ou mais projetos do Kanban.
3. Os cartões aparecem em **Issues**, identificados como `#12`, com busca e filtros por aberto/concluído, responsável e tag.
4. Os agentes usam as ferramentas de issue que já existem. Um link de cartão também funciona.

## Como cada coisa se traduz (propostas do agente)

| Kanban                                                                            | Mind Code                                                       |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Projeto (UUID)                                                                    | Escopo da ligação, exibido pelo nome. Arquivados não aparecem   |
| Número do cartão                                                                  | Chave (`12`), exibida como `#12`                                |
| Coluna                                                                            | Estado. Mover o cartão é mudar o estado. Fechado = etapa `done` |
| Tags e responsáveis                                                               | Labels e responsáveis, inclusive vários                         |
| Descrição, prioridade, prazo, categoria, subtarefas, checklist e nomes dos anexos | Corpo do cartão, só leitura                                     |
| Comentários                                                                       | Comentários. O autor será a integração, não a pessoa            |

- **Título e descrição não são editáveis aqui.** O corpo mostra também subtarefas e checklist; salvá-lo de volta estragaria a descrição.
- **Cartão novo** entra na primeira coluna da etapa `todo`; sem ela, na primeira coluna.
- **"Minhas" e "Criadas por mim" não funcionam**, porque o token não representa uma pessoa. A tela explica e indica o filtro por responsável.
- **Colunas com o mesmo nome:** a mudança é recusada em vez de escolher uma.

## Construção

- Novo pacote `packages/issue-tracker-kanban`, no molde do Jira: um cliente do MCP remoto (`POST https://task.mindhouse.com.br/mcp`) e o adaptador de `StandaloneIssueTrackerApi`.
- Endereço fixo, sem seguir redirecionamento. O token fica no cofre de segredos do servidor e não aparece em erros nem logs.
- As regras de etapa e de conflito seguem `mcp-servers/kanban` do mhaia, que já opera o Kanban. Escritas enviam a `version` do projeto e repetem até 3 vezes **somente** em `VERSION_CONFLICT`. Tempo esgotado não é repetido: a escrita pode ter ocorrido.
- `board_get` devolve o quadro inteiro. O quadro lido é reaproveitado enquanto a `version` em `projects_list` não mudar. Filtro, ordem e paginação acontecem no servidor do Mind Code.
- O cartão não tem data de modificação: usa-se o registro mais recente do histórico e, sem ele, a criação.
- O link do cartão traz UUID, não número. `IssueService.resolveUrl` passa a adotar a chave devolvida pelo conector, para que link e número apontem para o mesmo cartão. Linear e Jira não mudam de comportamento.
- Ícone e nome em web/desktop, `apps/mobile` e `apps/mobile-nitro`; traduções; `docs/user/source-control.md`; e as listas de pacotes do CI.

## Riscos e verificação

- **API fora do ar:** em 29/12/2026, `/health` respondeu 502 em todas as tentativas, com o site no ar. Sem ela não há teste real.
- **Código do Kanban não está nesta máquina.** O formato veio da ponte do Max e precisa ser confirmado com uma leitura real antes de concluir.
- **Texto do cartão é conteúdo externo**, não ordem do usuário. Isso pesa na etapa autônoma, que precisará definir quem pode disparar uma execução.
- Testes automatizados com respostas simuladas cobrem tradução, conflito de versão, escrita incerta e sigilo do token. O teste real começa só com leitura; mover e comentar, apenas em um cartão de teste indicado pelo usuário.
- Token mínimo: `projects_list`, `board_get`, `cards_create`, `cards_update`, `cards_move` e `comments_create`. Sem `cards_delete`.

## Próxima etapa, em outro desenho

Uma tarefa agendada por projeto pega um cartão elegível, move, executa e comenta o resultado. O Kanban só avisa quando um cartão é movido; cartões novos exigem consulta periódica ou mudança nele.
