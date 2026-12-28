# Mind Brain no Mind Code

A página **Memória** fica no rodapé do menu lateral da interface web e do aplicativo desktop que exibe essa interface. O endereço interno é `/memory`.

## Primeiro diagnóstico

1. Escolha o projeto e confira a pasta e o ambiente. A árvore mostra diretórios locais sob demanda, até 24 níveis e 150 entradas por pasta. Links, diretórios ocultos e algumas pastas de dados ou dependências ficam de fora.
2. **Executar primeiro diagnóstico** cria uma conversa local na raiz com o modelo configurado e envia a solicitação de análise. A execução usa o provedor escolhido e pode consumir a cota. A leitura inicial de manifestos antes do clique é local.
3. Responda no chat se o agente precisar esclarecer uma decisão. Confira as seções propostas, especialmente as referências. A existência de um arquivo não confirma a interpretação ou o número de linha.
4. **Aprovar ficha e ativar** habilita a memória para novas tarefas comuns na pasta principal. Se uma seção já existe, a aprovação substitui aquela seção. As demais continuam disponíveis. **Descartar** remove a proposta pendente.
5. Use **Desativar** para interromper a inclusão em novos pedidos ou **Esquecer** para remover a ficha e a proposta. O histórico das conversas anteriores permanece no Mind Code e no provedor conforme as respectivas configurações.

## Quando as fontes divergem

O diagnóstico prioriza o código atual para descrever o que o sistema faz. O analista compara o fluxo em uso com os testes, a memória e os guias do projeto. Se houver conflito, registra o comportamento observado e a regra prevista com as respectivas fontes. Quando a decisão depende de uma intenção que continua incerta, o analista pede confirmação no chat antes de concluir a ficha. Use **Novo diagnóstico completo** para iniciar uma conversa com a versão atual do pedido.

## Fluxograma

O diagnóstico completo pede uma seção visual depois de Arquitetura. Para uma ficha aprovada, **Gerar fluxogramas** inicia uma análise focada com o modelo do projeto. Revise a proposta antes de aprovar. **Atualizar fluxogramas** refaz essa seção. Se as fontes monitoradas mudaram, revise a ficha completa primeiro.

**Módulos** mostra as dependências da aplicação. **Fluxo da requisição** acompanha uma chamada de API ou, em projetos sem API, uma operação central. Clique no desenho para ampliar ou use **Código Mermaid** para inspecionar a fonte. O agente deve explicar quando não houver evidência para um desenho.

A ficha armazena os diagramas no projeto. O resumo e as referências textuais acompanham o contexto normal, sem incluir os blocos Mermaid. As fichas antigas continuam legíveis. A opção de remover a seção elimina os dois desenhos sem apagar os outros assuntos.

## Caminho dos dados

O servidor cria uma chave com o identificador, a data de criação e a raiz do projeto. O estado é gravado em JSON em `mind-brain` dentro do diretório de estado do servidor, fora do repositório analisado. O navegador mantém a referência da conversa por checkout. Uma sessão MCP elegível do próprio projeto pode registrar uma sugestão privada por `t3_mind_propose`. Sem essa chamada, a página tenta recuperar o bloco da resposta final do diagnóstico quando observa a conclusão da conversa. Uma sugestão pendente não pode ser substituída sem revisão.

A revisão de fontes usa um conjunto explícito de manifestos, guias e testes conhecidos. Alterações nessas fontes suspendem o envio até nova aprovação. Arquivos citados pelo agente fora desse conjunto não são monitorados automaticamente. O resumo segue para o provedor no início de turnos comuns da raiz. Worktrees, tarefas delegadas, conversas derivadas, comandos especiais e retomadas têm restrições para evitar reutilização indevida.

A biblioteca comum só recebe os identificadores das práticas predefinidas aprovadas para o servidor. O texto privado do projeto não é promovido. Apenas clientes com permissões de escrita em configurações e de leitura e escrita no sistema de arquivos podem aprovar. A captura da conversa exige também leitura da orquestração.

## Limites

A separação é por projeto registrado, dentro de um ambiente confiável. Usuários com leitura dos arquivos do ambiente podem ver as fichas dos projetos desse ambiente. Projetos com clientes que exigem barreiras de acesso distintas precisam de ambientes e permissões separados. A página não cria um isolamento do sistema operacional, não altera o acesso das outras ferramentas e não remove dados já enviados ao provedor. O pedido de análise orienta o agente a trabalhar em leitura e a conversa inicia com permissões supervisionadas. Não inclua credenciais ou dados pessoais na memória.

Os testes específicos ficam em `apps/server/src/mindBrain.test.ts` e usam pastas provisórias e dados fictícios.
