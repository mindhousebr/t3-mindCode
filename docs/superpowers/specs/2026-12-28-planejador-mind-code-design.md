# Planejador do Mind Code

## Objetivo

Quem chega com uma ideia deve poder descobrir o que quer construir conversando com o agente, revisar o que ficou decidido e autorizar a implementação. O agente investiga o projeto antes de perguntar e usa as respostas para decidir o que ainda precisa esclarecer.

## Decisões tomadas com o usuário

- **Modo nativo com skill própria.** O Mind Code conduz o planejamento com uma metodologia inspirada no brainstorming do Superpowers.
- **Conversa híbrida.** Uma pergunta por vez, com resposta aberta ou alternativas clicáveis conforme a decisão. O usuário sempre pode escrever sua própria resposta.
- **Bloqueio adaptativo.** Usar a proteção nativa quando disponível. Quando a orientação depender da skill, avisar que o agente ainda pode alterar arquivos.
- **Revisão contínua.** Apresentar o plano para aprovação e permitir ajustes pelo próprio chat. Toda alteração exige aprovação da versão atualizada.

Os detalhes de interação e integração a seguir são propostas para a primeira versão. O exemplo da loja ilustra o comportamento. As abas da demonstração e o seletor para comparar formatos ficam fora do produto.

## Abordagens

- **Só skill.** Reaproveita as instruções compartilhadas, com pouco trabalho de interface. Depende do agente para manter a etapa de planejamento e não oferece uma ação confiável de aprovação.
- **Só modo nativo.** Recupera os controles e aproveita o plano de cada provedor. As perguntas e a qualidade da investigação variam conforme o agente.
- **Modo nativo com skill própria, escolhido pelo usuário.** O Mind Code controla o início, a revisão e a passagem para execução. A skill orienta a conversa. Exige integrar os provedores, mas permite melhorar o método de descoberta sem redesenhar os controles.

## Experiência proposta

### Iniciar e sair

Na conversa nova, **Planejar nova ideia** fica abaixo do campo de mensagem. Em uma conversa existente, a opção também fica nos controles do compositor. A paleta de comandos e o atalho configurável `Shift+Tab` ativam a mesma ação. O atalho só atua com foco no compositor e preserva recuo em listas, blocos de código e navegação em menus. No celular a ação é acessível por toque e pelo teclado físico.

Ativar preserva o rascunho, os anexos, o modelo e a configuração de permissões do usuário. O indicador **Planejando** aparece antes do envio. O botão apenas muda o modo. A primeira mensagem inicia a investigação. Durante um turno normal, o usuário termina ou interrompe o turno antes de mudar de modo. Para planejar, usa um agente por vez.

**Sair do planejamento** volta ao chat comum sem executar a proposta. Se houver uma pergunta ou turno em andamento, a saída interrompe a espera ou o turno antes da troca. O histórico continua legível. É possível reabrir o planejamento na mesma conversa e pedir uma versão atualizada. Novas conversas começam no modo comum.

### Mostrar a proteção disponível

O servidor verifica a proteção efetiva da combinação de provedor, modelo, permissões e ambiente. A capacidade de apresentar um plano é independente da capacidade de impedir alterações no projeto.

- Se houver uma restrição nativa que impeça alterações, aplicá-la durante o planejamento e indicar **Somente leitura**. A restrição temporária termina ao sair ou ao aprovar, respeitando as permissões originais.
- Se o bloqueio for parcial, inexistente ou desconhecido, mostrar antes da primeira mensagem e manter visível durante o planejamento o aviso **“O agente foi orientado a esperar sua aprovação, mas ainda pode alterar arquivos.”** O usuário pode continuar com esse agente, trocar de agente ou sair.

Reavaliar ao trocar de agente, mudar permissões ou retomar em outro ambiente. Se a proteção diminuir, interromper o envio automático e exibir o aviso antes de continuar. Uma tarefa sem usuário presente aguarda intervenção nessa situação. Nunca ampliar permissões para obter compatibilidade.

### Conversar

1. O agente lê o pedido, o histórico pertinente e o código disponível. Usa o contexto revisado do Mind Brain quando habilitado e relevante. Não repete perguntas já respondidas pelo projeto. Se faltar acesso, explica a limitação.
2. Se o objetivo ainda estiver aberto, pergunta em linguagem simples, sem sugerir respostas. Uma pergunta possível é “O que você quer fazer com os pedidos depois de exportar?”
3. Quando há uma decisão concreta, apresenta duas ou três alternativas, explica a consequência de cada uma e recomenda uma com justificativa. O usuário pode clicar em uma alternativa ou escrever a sua. Nada é enviado automaticamente por tempo ou pela recomendação.
4. A resposta entra no histórico e define a próxima pergunta. Se o usuário corrigir uma resposta anterior, o agente reconsidera as decisões afetadas. Se disser “decida por mim”, o agente assume as decisões restantes e as identifica no plano. Isso não autoriza execução.
5. Assim que decisões relevantes estiverem resolvidas, o agente apresenta o plano. Um pedido já completo pode ir direto à revisão. Não há roteiro fixo, contador de perguntas ou segunda aprovação para uma especificação intermediária.

Por exemplo, após saber que a pessoa fecha o mês no Excel, o agente usa o que encontrou sobre paginação para perguntar se a planilha inclui todas as páginas filtradas ou apenas os pedidos marcados. A escolha muda os critérios de verificação do plano.

### Revisar e aprovar

O cartão **Plano proposto** contém objetivo, escopo e exclusões, decisões do usuário, suposições do agente, abordagem, etapas, riscos relevantes e como verificar o resultado. A extensão acompanha a tarefa. As ações existentes de citar, copiar e salvar continuam disponíveis. Não há criação automática de arquivos ou commits.

O usuário continua escrevendo no chat ou citando trechos do plano. **Pedir ajustes** é um atalho opcional que leva ao mesmo campo de mensagem. Quando o servidor aceita uma mensagem sobre a proposta, suspende a aprovação em todos os dispositivos enquanto o agente responde.

| Mensagem após a proposta                       | Resultado esperado                                                                                                                      |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| “Por que você recomenda uma linha por pedido?” | O agente explica a decisão. Se o escopo continua igual, a mesma versão volta a ficar disponível para aprovação.                         |
| “Inclua também o total do mês.”                | A versão anterior fica apenas no histórico. O agente incorpora o novo requisito e apresenta uma nova versão completa para aprovação.    |
| “E se fosse uma linha por produto?”            | Se houver dúvida entre uma hipótese e uma mudança, o agente pergunta qual era a intenção. A aprovação continua suspensa até esclarecer. |

Uma revisão interrompida ou com erro continua pendente até ser retomada. Para reativar a aprovação da mesma versão, o agente precisa indicar ao servidor que apenas esclareceu uma dúvida e manteve o plano intacto.

**Aprovar e executar** inicia uma única implementação na mesma conversa, usando o texto integral da versão aprovada. O modo volta ao normal e o provedor mantém as confirmações exigidas pelas permissões vigentes. Digitar “sim”, fechar o aplicativo ou deixar uma pergunta sem resposta nunca aciona esse botão. O usuário pode deixar o plano pendente e retomá-lo em outro dispositivo.

## Integração e limites

- **Skill.** O servidor fornece instruções próprias, versionadas com o produto e ativadas pelo modo de planejamento. Reaproveitar o envio de contexto das skills, sem exigir instalação do Superpowers, importar arquivos auxiliares ou substituir skills pessoais. Reaplicar o contexto ao retomar a sessão quando preciso. Na saída, encerrar a orientação de planejamento inclusive em sessões reutilizadas.
- **Provedores.** Decidir por capacidade da instância. Usar o modo `plan` e os cartões nativos quando suportados. Os adaptadores de Codex, Claude Code, Grok Build e GitHub Copilot declaram `emitsProposedPlan`. Essa declaração, isoladamente, não garante bloqueio de escrita. A skill orienta o agente a investigar, propor e aguardar, sem iniciar a implementação.
- **Planejamento pela skill.** Quando faltar suporte nativo, manter o estado de planejamento no Mind Code e respeitar os modos reais do provedor. A skill entrega a proposta por uma ferramenta do Mind Code ou, sem essa ferramenta, por uma resposta final em formato explícito e validado. O servidor a converte no mesmo cartão de plano. Só oferecer o modo integrado quando for possível produzir esse cartão. Se a entrega falhar, manter a conversa em planejamento e oferecer nova tentativa ou troca de agente. A ausência de proteção técnica sempre exige o aviso.
- **Perguntas.** Priorizar perguntas estruturadas nativas com resposta livre. O adaptador do Grok Build declara `supportsStructuredQuestions: false`. Quando necessário, uma ferramenta do Mind Code disponível no planejamento permite publicar uma pergunta com alternativas usando a interface de perguntas existente. Se o agente não puder usá-la, apresentar as alternativas em texto e esperar a próxima mensagem. Nunca interpretar prosa arbitrária como autorização ou como comando.
- **Estado.** Reutilizar perguntas pendentes e artefatos `proposed_plan`. Uma lista de tarefas, um plano parcial ou texto comum não habilita aprovação. Ao concluir uma revisão, registrar se a versão foi mantida, substituída ou aguarda esclarecimento. Validar no servidor a conversa, o projeto, o modo, as permissões, a versão ativa e a ausência de revisão ou execução em curso. Vincular a implementação à proposta via `sourcePlanRef`. Invalidar versões antigas inclusive se o provedor reutilizar o identificador. Aprovar duas vezes, inclusive de dispositivos distintos, não duplica a execução.
- **Recuperação.** Se o envio falhar antes de ser aceito, manter o texto e permitir tentar novamente após sincronizar. Se a execução já começou, mostrar seu estado. Se uma pergunta nativa expirar, oferecer retomar o planejamento. Uma mudança para provedor incompatível exige sair do modo ou escolher outro compatível. Nunca reenviar como execução comum por falha de conexão.
- **Superfícies.** Web, desktop e os dois clientes móveis usam regras comuns de estado em `client-runtime`, contratos compartilhados e serviços do servidor. Manter paridade local, remota e por túnel. Traduzir os controles e documentar o fluxo. Agentes e tarefas agendadas podem iniciar o planejamento pelos serviços autorizados e aguardar uma pessoa. Não podem aprovar o próprio plano.

## Como validar

- Confirmar que uma pergunta aberta leva a uma escolha contextual, que uma resposta fora das opções muda o plano e que um pedido completo chega à revisão sem perguntas desnecessárias.
- Testar bloqueio nativo, acesso total sem garantia de bloqueio, perda de proteção durante a conversa, Grok sem perguntas nativas e um agente dependente da skill para entregar o cartão.
- Exercitar os três exemplos de revisão pelo chat, com e sem o atalho. Verificar que um segundo dispositivo não pode aprovar uma versão desatualizada ou em revisão.
- Testar interrupção, saída sem execução, retomada remota e duas aprovações concorrentes. Conferir que o modo comum permanece inalterado. Avaliar a skill em casos reais de conversa e verificar o fluxo visual nas quatro superfícies.

## Decisões de implementação

Ficam a cargo de quem implementar a composição dos controles existentes, os detalhes de persistência da revisão, o formato interno da ferramenta de perguntas e o texto final da skill. A primeira versão não inclui editor de documentos independente, execução em outra conversa, gerenciamento de tarefas ou geração de protótipos pelo planejador.
