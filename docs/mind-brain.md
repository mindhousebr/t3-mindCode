# Mind Brain no Mind Code

No navegador e no desktop, abra **Memória** no menu lateral. Nos dois aplicativos móveis, abra as configurações do projeto e escolha **Mind Brain** na pasta desejada. Confira o projeto e o ambiente antes de revisar.

## Aprender com o trabalho cotidiano

O aprendizado local começa ligado, inclusive antes do primeiro diagnóstico. Ao concluir uma tarefa com sucesso, o servidor procura decisões explícitas e regras na mensagem do usuário e na resposta final. Também examina os arquivos do turno e resultados de testes reconhecidos. A coleta usa regras locais em português e inglês, sem uma segunda chamada ao modelo. Um turno pode terminar sem gerar sugestão.

- A atividade recente mostra até 20 turnos dos últimos sete dias. Os registros antigos deixam de aparecer e são eliminados na próxima gravação. O servidor guarda os nomes de testes reconhecidos e seus resultados, sem guardar comandos completos ou a saída do terminal na ficha.
- Abra a fila para conferir a origem, os arquivos e a classificação de cada sugestão. Uma inferência pode estar errada. Edite o texto, aprove ou descarte. A aprovação em lote exclui conflitos e evidências divergentes. Um descarte evita novas sugestões iguais com os mesmos caminhos.
- Ao aprovar, você ativa o contexto para o projeto. A seleção considera a tarefa e dá prioridade às referências relevantes. O provedor pode receber também os nomes de arquivos recentes do checkout. O texto de sugestões pendentes fica fora do contexto.
- **Pausar o aprendizado** interrompe a coleta. **Desativar a memória** interrompe o envio de contexto. São controles independentes. **Esquecer o projeto** apaga a ficha, o histórico, a atividade e as propostas, e pausa a coleta.

A fila comporta 48 sugestões e a ficha comporta 48 aprendizados individuais além das seções do diagnóstico. Quando a fila está cheia, revise os itens para abrir espaço.

## Corrigir, esquecer e restaurar

Ao detectar uma possível correção, o Mind Brain mostra os conhecimentos em conflito. Confira as fontes e escolha entre substituir a orientação anterior, manter ambas ou descartar a proposta. Você também pode editar, marcar como obsoleto ou revalidar cada item. Marcar como obsoleto preserva o texto para consulta e o retira dos próximos pedidos.

O histórico permite recuperar uma das 12 versões anteriores da ficha. Restaurar preserva a escolha atual de enviar ou não contexto, as sugestões pendentes e as preferências do ambiente. Esquecer um item também o remove das versões recuperáveis.

## Compartilhar preferências entre projetos

Escreva e aprove uma preferência do ambiente para aplicá-la aos projetos com memória ativa nesse servidor. Por exemplo, você pode pedir explicações em português. O limite é de 12 preferências. Revogue individualmente as que deixarem de servir. A biblioteca de práticas continua disponível. Nenhum aprendizado privado é promovido automaticamente. Esquecer um projeto preserva as preferências compartilhadas.

## Diagnóstico completo opcional

1. Escolha o projeto e confira a pasta e o ambiente. A árvore mostra diretórios locais sob demanda, até 24 níveis e 150 entradas por pasta. Links, diretórios ocultos e algumas pastas de dados ou dependências ficam de fora.
2. **Executar primeiro diagnóstico** cria uma conversa local na raiz com o modelo configurado e envia a solicitação de análise. A execução usa o provedor escolhido e pode consumir a cota. A leitura inicial de manifestos antes do clique é local.
3. Responda no chat se o agente precisar esclarecer uma decisão. Confira as seções propostas, especialmente as referências. A existência de um arquivo não confirma a interpretação ou o número de linha.
4. **Aprovar ficha e ativar** habilita a memória para novas tarefas elegíveis do projeto. Se uma seção já existe, a aprovação substitui aquela seção. As demais continuam disponíveis. **Descartar** remove a proposta pendente.
5. Use **Desativar** para interromper a inclusão em novos pedidos ou **Esquecer** para remover a ficha e a proposta. O histórico das conversas anteriores permanece no Mind Code e no provedor conforme as respectivas configurações.

## Quando as fontes divergem

O diagnóstico prioriza o código atual para descrever o que o sistema faz. O analista compara o fluxo em uso com os testes, a memória e os guias do projeto. Se houver conflito, registra o comportamento observado e a regra prevista com as respectivas fontes. Quando a decisão depende de uma intenção que continua incerta, o analista pede confirmação no chat antes de concluir a ficha. Use **Novo diagnóstico completo** para iniciar uma conversa com a versão atual do pedido.

## Fluxograma

O diagnóstico completo pede uma seção visual depois de Arquitetura. Para uma ficha aprovada, **Gerar fluxogramas** inicia uma análise focada com o modelo do projeto. Revise a proposta antes de aprovar. **Atualizar fluxogramas** refaz essa seção. Se as fontes do desenho mudaram, confira o diagrama antes de revalidá-lo.

**Módulos** mostra as dependências da aplicação. **Fluxo da requisição** acompanha uma chamada de API ou, em projetos sem API, uma operação central. Clique no desenho para ampliar ou use **Código Mermaid** para inspecionar a fonte. O agente deve explicar quando não houver evidência para um desenho.

A ficha armazena os diagramas no projeto. O resumo e as referências textuais acompanham o contexto normal, sem incluir os blocos Mermaid. As fichas antigas continuam legíveis. A opção de remover a seção elimina os dois desenhos sem apagar os outros assuntos.

## Caminho dos dados

O servidor cria uma chave com o identificador, a data de criação e a raiz do projeto. O estado é gravado em JSON em `mind-brain` dentro do diretório de estado do servidor, fora do repositório analisado. O navegador mantém a referência da conversa por checkout. Uma sessão MCP elegível do próprio projeto pode registrar uma sugestão privada por `t3_mind_propose`. Sem essa chamada, a página tenta recuperar o bloco da resposta final do diagnóstico quando observa a conclusão da conversa. O diagnóstico pendente continua separado da fila de aprendizados.

A descoberta local examina uma amostra limitada de manifestos, guias, documentação, testes e pontos de entrada de diferentes linguagens. Arquivos citados e confirmados na ficha são verificados individualmente, mesmo fora da amostra. A alteração de uma citação suspende apenas os itens dependentes. Notas novas sem citações continuam ativas.

Em fichas antigas sem registros por fonte, revise e revalide cada seção e a nota separadamente. Elas ficam visíveis para consulta e só voltam ao contexto depois dessa revisão. Ligar a memória ou aprovar outra sugestão preserva as pendências.

Tarefas delegadas do mesmo projeto e worktrees Git com vínculo verificado recebem o contexto aprovado. O agente recebe um aviso de divergência possível. O servidor confere as citações na raiz e no checkout. Uma sugestão da worktree com fontes diferentes fica bloqueada até que a raiz corresponda à evidência da tarefa. A atividade operacional de outra pasta não acompanha o pedido. Conversas laterais, retomadas manuais e comandos especiais têm restrições de uso.

A consulta exige leitura da orquestração e do sistema de arquivos. Alterações exigem também escrita em configurações e no sistema de arquivos. A aprovação é humana, inclusive para preferências globais.

## Limites

A separação é por projeto registrado, dentro de um ambiente confiável. Usuários com leitura dos arquivos do ambiente podem ver as fichas dos projetos desse ambiente. Projetos com clientes que exigem barreiras de acesso distintas precisam de ambientes e permissões separados. A página não cria um isolamento do sistema operacional, não altera o acesso das outras ferramentas e não remove dados já enviados ao provedor. O pedido de análise orienta o agente a trabalhar em leitura e a conversa inicia com permissões supervisionadas. Não inclua credenciais ou dados pessoais na memória.

Os testes usam pastas provisórias e dados fictícios.
