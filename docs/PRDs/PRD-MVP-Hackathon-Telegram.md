# PRD — MVP Hackathon: Rede de Conhecimento Humano para Agentes de IA


**Current interaction contract:** [PRD-07 M10](PRD-Melhoria-Interacao-Especialista-Agente.md#m10--ordinary-chat-specialist-sessions) supersedes the historical mandatory Reply, immediate answer submission and question-resend descriptions below. The revised session flow is implemented and verified locally; revised real-channel/financial validation and explicit user acceptance remain pending. Earlier checked criteria preserve their original accepted scope.

## 1. Objetivo do MVP

Demonstrar o ciclo completo de uma consulta entre um agente de IA (via MCP) e um especialista humano, usando o Telegram como interface do especialista. O foco é provar a mecânica de comunicação e integração entre agente e humano, não a economia do produto.

## 2. Decisão de arquitetura: Telegram em vez de webapp própria

O MVP não terá interface web para especialistas. O Telegram já resolve chat, notificação push, histórico e identificação do usuário — construir isso do zero não testaria a hipótese principal do hackathon.

Isso concentra o esforço de desenvolvimento na única coisa que precisa ser provada: **um agente de IA consegue recorrer a conhecimento humano sob demanda e continuar essa interação de forma estruturada.**

Duas restrições da Telegram Bot API decorrem dessa escolha e afetam o desenho abaixo:

- Um bot não pode iniciar conversa com um usuário que nunca deu `/start` nele. Por isso, cada especialista do MVP precisa iniciar o bot manualmente antes da demo — não há como o backend "empurrar" a primeira mensagem para alguém que nunca abriu o chat.
- O roteamento de resposta para a call correta depende do especialista responder **usando reply** na mensagem original do bot (não uma mensagem solta). O Telegram inclui o `message_id` respondido no payload do webhook — é esse campo que a tabela `telegram_messages` existe para mapear.
- Para reduzir erros de uso, a pergunta inicial de cada call e o primeiro follow-up devem incluir uma instrução curta em inglês informando que o especialista precisa usar a ação **Reply** diretamente naquela mensagem. No MVP, essa instrução pode ser repetida em todas as perguntas e follow-ups.

## 3. Escopo funcional

**Dentro do escopo:**
1. Agente (via MCP) abre uma consulta a um especialista.
2. Backend registra a consulta e envia a pergunta ao especialista pelo Telegram.
3. Especialista responde pelo Telegram, usando reply na mensagem do bot.
4. Resposta fica disponível para o agente, com atribuição de quem respondeu.
5. Agente pode enviar follow-ups na mesma consulta; especialista responde da mesma forma.

**Fora do escopo:** pagamentos, Solana, criptografia de conteúdo, matching automático de especialistas, credenciamento, licenciamento, Knowledge Objects, interface web para especialistas, autenticação completa de usuários e especialistas.

## 4. Arquitetura

```text
Usuário → Claude/Codex CLI → MCP Server → Backend (API + DB) ⇄ Telegram Bot API ⇄ Especialista
```

O backend é a fonte de verdade. O Telegram é só a camada de interação com o especialista — todo o estado da conversa (quem perguntou o quê, o que já foi respondido) vive no banco, não no Telegram.

**Ciclo de uma consulta**, do disparo à resposta:

```text
ask_expert(question, topic)
  → POST /calls no backend → call criada (status: open)
  → backend envia a pergunta ao especialista via Telegram Bot API
  → especialista responde no Telegram (reply à mensagem do bot)
  → Telegram webhook → POST /telegram/webhook
  → backend resolve reply_to_message_id → mensagem de domínio → call_id → expert_id
  → resposta salva em `messages` com vínculo à pergunta respondida
  → call passa a status: answered somente se aquela era a pergunta pendente atual
get_answer(call_id)
  → GET /calls/:id → mensagens do especialista ainda não retornadas ao agente
send_followup(call_id, message)
  → POST /calls/:id/messages (author: user)
  → backend envia o follow-up ao especialista via Telegram, novamente como mensagem própria para reply
  → especialista responde → mesmo caminho de webhook acima
```

## 5. Modelo de dados mínimo

**`experts`**
`id`, `name`, `specialty`, `telegram_user_id` (único). O cadastro pelo chat acrescenta `education`, `email`, `phone` e `profile_updated_at`, privados e nullable para preservar especialistas existentes. O contrato posterior de privacidade controla a projeção pública de nome e contato.

**`calls`**
`id`, `expert_id`, `original_question`, `original_message_id`, `pending_message_id`, `topic`, `status`, `created_at`
Status: `open` → `answered` → `closed`
Uma call `open` possui exatamente uma pergunta pendente. `original_message_id` preserva a identidade da pergunta inicial e `pending_message_id` identifica a pergunta cuja resposta pode mover a call para `answered`. Uma resposta atrasada a uma pergunta anterior é armazenada, mas não encerra a pergunta atual.
Restrição: no MVP, um `expert_id` só pode ter **uma call em `open` por vez**. Isso simplifica o teste de concorrência do Milestone 4 e evita ambiguidade se duas mensagens chegarem próximas no tempo — a validação de reply-to já resolve o roteamento, mas essa restrição elimina uma classe inteira de bugs por engano do próprio especialista.

**`messages`**
`id`, `call_id`, `author` (`user` | `expert`), `content`, `reply_to_message_id` (nullable), `created_at`, `delivered_to_agent` (boolean, default `false`)
A pergunta inicial e todos os follow-ups são mensagens `user`. Uma resposta `expert` nova armazena em `reply_to_message_id` o ID exato da pergunta respondida. Respostas históricas anteriores à migração podem ter esse campo nulo porque o vínculo não pode ser reconstruído com segurança.
O campo `delivered_to_agent` é o mecanismo de "mensagens ainda não consumidas": `get_answer` retorna as mensagens do especialista com esse campo em `false` e as marca como `true` ao retornar.

**`telegram_messages`**
`telegram_message_id`, `call_id`, `expert_id`, `source_message_id`
Preenchida a cada pergunta que o bot **envia** ao especialista. `source_message_id` aponta para a mensagem `user` correspondente, permitindo ao webhook resolver `reply_to_message_id do Telegram → pergunta de domínio → call_id`.

## 6. Tools do MCP Server

| Tool | Ação | Retorno |
|---|---|---|
| `ask_expert(question, topic)` | Cria a call, envia a pergunta ao especialista no Telegram | `call_id`, `status` |
| `send_followup(call_id, message)` | Adiciona mensagem à call, envia follow-up no Telegram | `status` |
| `get_answer(call_id)` | Retorna mensagens do especialista com `delivered_to_agent = false`, incluindo a pergunta respondida em `replyTo`, e marca como entregues | `status`, `expert`, `messages` |

## 7. Endpoints do backend

```text
POST /calls
GET  /calls/:id
POST /calls/:id/messages
POST /telegram/webhook
```

O webhook é responsável por: identificar o especialista pelo `telegram_user_id` do remetente, resolver `reply_to_message_id` para a mensagem de domínio correspondente via `telegram_messages`, salvar a resposta com essa atribuição e atualizar o status somente quando a resposta estiver ligada à pergunta pendente atual.

Uma mensagem de texto enviada por um especialista conhecido sem `reply_to_message_id` válido não deve ser registrada como resposta nem alterar o status da call. O webhook deve aceitá-la sem erro, registrar o motivo no log e enviar ao especialista uma orientação como: **“To submit your answer, use Reply on the specific question from this bot. Standalone messages are not recorded.”** Essa orientação não deve ser registrada em `telegram_messages` como uma pergunta respondível e seu envio deve ser idempotente por `update_id`, evitando avisos duplicados em retries do Telegram. Mensagens sem reply enviadas por usuários que não são especialistas cadastrados continuam sendo ignoradas, sem revelar informações sobre calls ou especialistas.

## 8. Milestones

### Milestone 1 — Backend
- [x] Schema do banco (`experts`, `calls`, `messages`, `telegram_messages`)
- [x] Subir Postgres em container no docker
- [x] `POST /calls`, `GET /calls/:id`, `POST /calls/:id/messages`
- [x] Seed de 2–3 especialistas com `telegram_user_id` associado

### Milestone 2 — MCP Server
- [x] Configurar projeto com SDK oficial
- [x] Implementar `ask_expert`, `send_followup`, `get_answer`
- [ ] Testar com Claude Desktop. **Adiado**
- [x] Validar integração com Codex CLI

### Milestone 3 — Telegram Bot
- [x] Criar o bot e configurar webhook (aplicação precisa estar acessível publicamente durante a demo)
- [x] Garantir que cada especialista seedado já deu `/start` no bot antes da demo
- [x] Enviar nova Expert Call e registrar em `telegram_messages`
- [x] Receber resposta via webhook e resolver `reply_to_message_id → call_id`
- [x] Enviar follow-up como nova mensagem própria (para permitir novo reply)
- [x] Preservar e retornar qual pergunta cada resposta respondeu, sem confundir pergunta inicial e follow-up
- [x] Manter a call aberta quando chegar uma resposta atrasada para uma pergunta anterior
- [x] Incluir nas primeiras mensagens de cada call uma instrução em inglês para responder usando **Reply** diretamente na pergunta
- [x] Ao receber texto solto de especialista conhecido, não salvar como resposta e enviar orientação idempotente para usar **Reply** na pergunta original
- [x] Ignorar sem erro mensagens inválidas ou de remetentes desconhecidos, sem expor dados da call

### Milestone 4 — Integração ponta a ponta

**Scope change (2026-10-24):** the planned direct-question/Reply-only flow is superseded by [PRD-07 M10](PRD-Melhoria-Interacao-Especialista-Agente.md): generic invitation before the question, ordinary ACCEPT/DECLINE, private answer draft with YES/NO confirmation, one non-closed session including answered calls, persisted free-response windows and 50%/80% reminders. Reason: the user's session interaction requirements. Exact attribution remains internal; valid optional historical Replies remain supported. Original milestone acceptance is preserved, while this added scope needs its own verification/acceptance. Evidence and impact: M10, migration 026, session integration tests and WORKLOG, "Improve specialist session conversation". Historical Reply requirements elsewhere describe the original contract.
- [x] Consulta inicial completa: `ask_expert` → Telegram → resposta → `get_answer`
- [x] Follow-up completo dentro da mesma call
- [ ] Duas calls simultâneas com especialistas diferentes não se misturam -> **ADIADO POR FALTA DE ESPECILISTAS REAIS**
- [ ] Confirmar que a restrição de uma call aberta por especialista é respeitada
- [ ] Resposta atribuída ao especialista correto

### Milestone 5 — Polimento para demo
- [ ] Roteiro de demonstração
- [ ] Pergunta realista de pesquisa de mercado B2B
- [ ] Tratar: call inexistente, especialista sem `/start` dado, reply sem call associada
- [ ] README com setup e execução local

## 9. Riscos técnicos a validar cedo

- **Suporte MCP no client de destino**: Claude Desktop e Codex CLI suportam servidores locais via stdio; o Codex CLI também aceita Streamable HTTP — validar ambos os transportes antes da demo.
- **Onboarding do especialista no Telegram**: se algum especialista da demo não tiver dado `/start` no bot com antecedência, o backend não consegue notificá-lo ao vivo. Resolver isso é pré-requisito de logística da demo, não só de código.
- **Exposição pública do webhook**: sem um endpoint acessível de fora (ngrok ou deploy real), o Telegram não entrega os eventos — testar isso cedo, não no dia da demo.
- **Roteamento por reply**: é o único mecanismo de correlação resposta↔call. Para evitar perda silenciosa, as perguntas orientam o uso de **Reply** e o Milestone 3 exige que uma mensagem solta de especialista conhecido receba um aviso automático, sem ser atribuída a nenhuma call.

## 10. Critério de sucesso

Demonstrar, sem intervenção manual no transporte de mensagens e sem mistura entre consultas simultâneas:

Agente identifica necessidade → abre Expert Call → especialista recebe no Telegram → responde → resposta retorna ao agente → agente faz follow-up → especialista responde de novo.

## 11. Proposta em avaliação — validação antes da entrega e feedback da sessão

**Status:** proposta de evolução, ainda não implementada e fora do escopo funcional do MVP atual. Se aprovada, ela substitui o comportamento atual em que uma resposta corretamente roteada fica imediatamente disponível em `get_answer`.

> **Nota de precedência sobre remuneração:** as menções desta seção a pagamento base, bônus de uso e elegibilidade financeira registram uma proposta anterior e não definem mais a direção econômica do produto. O modelo vigente está consolidado em `PROJETO.md`: fundo fixo compartilhado, divisão inicialmente igualitária entre respostas válidas, nenhum bônus de primeira resposta ou de utilização, liquidação antes da entrega e ponderação futura somente após calibração. A especificação implementável será feita em um PRD posterior. Esta nota não altera o escopo, os milestones, os critérios de aceitação nem o comportamento do MVP Telegram atual.

### Regra de produto proposta

1. Toda resposta do especialista é armazenada internamente como `pending_validation` e não é enviada diretamente ao chat ou agente externo.
2. Um Answer Validation Gate verifica apenas se a resposta atende à pergunta específica identificada por `reply_to_message_id`.
3. A validação não decide se a resposta é verdadeira, correta, segura, completa ou superior a outras respostas. Uma resposta pode ser válida e factualmente incorreta.
4. Somente respostas com status `valid` podem ser retornadas por `get_answer` e se tornar elegíveis para remuneração.
5. Respostas `invalid` não são entregues nem remuneradas. Resultados inconclusivos usam `needs_review` e permanecem retidos; não existe fallback permissivo para entrega ou pagamento.
6. Ao encerrar a sessão, o especialista recebe feedback consolidado de cada resposta e dos ganhos daquela sessão.

### Avaliação preliminar

A proposta é recomendada como direção de produto porque impede que mensagens que não respondem à pergunta cheguem ao usuário, alinha a remuneração ao trabalho efetivamente solicitado e oferece transparência ao especialista no fechamento da sessão. A aprovação deve ser condicionada a critérios de validade publicados, decisões rastreáveis, revisão de casos inconclusivos e medição da latência adicionada pelo gate.

O principal risco é transformar uma verificação estreita de aderência em uma avaliação opaca de qualidade ou verdade. Isso poderia rejeitar respostas legítimas, favorecer respostas que concordam com o modelo e criar disputas financeiras. Por isso, o avaliador não deve sintetizar a resposta final nem decidir preços, e nenhuma interface pode chamar `valid` de “correta” ou `invalid` de “incorreta”.

### Estados e rastreabilidade propostos

Cada resposta de especialista passa por `pending_validation` → `valid` | `invalid` | `needs_review`. A decisão precisa registrar, no mínimo, `message_id`, `question_message_id`, versão da resposta, status, código e texto curto do motivo, tipo ou identidade do avaliador, versão da política e data da decisão.

Uma **sessão completa** é uma call encerrada por conclusão explícita, prazo final ou cancelamento, sem pergunta pendente e sem resposta em `pending_validation` ou `needs_review`. O resumo final do especialista deve informar:

- pergunta e resposta avaliadas;
- resultado e motivo da validação, sem afirmar correção factual;
- valor base elegível por resposta;
- bônus de uso, quando houver;
- total da sessão;
- estado de liquidação: `not_eligible`, `eligible`, `processing`, `paid` ou `failed`;
- referência da transação, quando já existir.

### Impacto esperado no contrato atual

- `messages` precisa armazenar o estado de validação sem reutilizar `delivered_to_agent` como evidência de validade.
- `get_answer` deve filtrar exclusivamente respostas `valid`; respostas retidas não podem ser inferidas pelo conteúdo retornado.
- O fechamento da call precisa ser explícito para disparar o feedback consolidado e não pode ocorrer com validações pendentes.
- A elegibilidade financeira deve apontar para uma decisão de validade versionada e impedir pagamento duplicado.
- O especialista precisa ter um caminho de contestação; durante a contestação, entrega e pagamento permanecem suspensos para aquela resposta.

### Critérios de aceitação para uma futura implementação

- [ ] Uma resposta recém-recebida não aparece em `get_answer` antes da decisão de validade.
- [ ] Uma resposta `valid` aparece uma única vez em `get_answer` e se torna elegível para pagamento.
- [ ] Uma resposta `invalid` nunca aparece em `get_answer` e não gera autorização de pagamento.
- [ ] Uma decisão `needs_review` falha de modo fechado, sem entrega e sem remuneração até resolução.
- [ ] A justificativa de validade não usa linguagem que certifique acurácia factual.
- [ ] O encerramento da sessão envia ao especialista um único resumo idempotente com feedback e ganhos discriminados.
- [ ] O resumo diferencia valores elegíveis, em processamento, pagos, falhos e não elegíveis.
- [ ] Reprocessamento de webhook, validação, fechamento ou pagamento não duplica entrega, feedback ou remuneração.

### Questões a decidir antes da implementação

- Quem faz a primeira avaliação: regras determinísticas, LLM, revisor humano ou modelo híbrido?
- Quais critérios mínimos demonstram que uma resposta realmente atendeu à pergunta sem transformar o gate em avaliação de qualidade ou verdade?
- Qual prazo e qual responsável resolvem `needs_review` e contestações?
- O especialista recebe aviso imediato de cada decisão ou apenas o relatório consolidado obrigatório ao final?
- Quem pode encerrar uma sessão e qual é o comportamento para expiração, cancelamento e falha de pagamento?

Nenhum item acima deve ser marcado como concluído antes da implementação, verificação e confirmação do usuário.

## 12. Cadastro do especialista pelo chat do Telegram

Solicitação de implementação em 2026-10-06: permitir autocadastro no chat privado, com nome, especialidade, formação, e-mail e telefone obrigatórios. Este fluxo é independente do Mini App e não implementa seus formulários empresariais, estratégias, prova de carteira ou milestones M2–M5.

- `/start` apresenta o bot; `/register` inicia ou retoma o rascunho. Cada campo chega por mensagem de texto em inglês na interface, com validação no servidor. Nome/especialidade têm limite de 120 caracteres, formação de 1.000 e e-mail de 200; telefone exige `+`, código de país e 8–15 dígitos. Dados são declarados, sem verificação de identidade ou credenciais.
- Rascunho persiste entre reinícios e não é roteável. `/back` permite revisão, `/register restart` reinicia, `/cancel` descarta somente o rascunho e `/confirm` ativa ou atualiza o perfil após revisão completa. `/profile` mostra os dados salvos somente ao titular no chat privado.
- Telegram ID vem do remetente autenticado pelo webhook, nunca de um campo informado pelo usuário. Cadastro, confirmação, evento sem valores pessoais e aviso são transacionais e idempotentes por update. Mensagens antigas não avançam a etapa seguinte; envio incerto segue a política existente de não repetição automática.
- Atualização preserva ID, alias, carteira, cobrança, janela, contato de divulgação e histórico. Seed posterior não sobrescreve perfil confirmado pelo chat. Novas contas mantêm identidade oculta e cobrança ligada, com carteira necessária para consultas pagas; `/charge off` habilita respostas gratuitas.
- Formação, e-mail e telefone são dados privados de conta, não retornados ao agente nem durante uma janela. E-mail/telefone não preenchem `/contact` automaticamente. Nome segue a política de identidade já implementada. Logs e eventos não copiam valores pessoais; revisão/perfil ficam na fila privada de avisos. Não há novo prazo automático de retenção de rascunhos.
- Reply a uma pergunta de consulta mantém a atribuição de resposta durante edição de perfil. Comandos de cadastro exigem envio sem Reply. Desde a solicitação de 2026-10-06, mensagens de remetentes sem cadastro nem rascunho no chat privado correspondente recebem automaticamente boas-vindas e convite para `/register`, idempotente por update. Isso substitui a regra anterior de silêncio para desconhecidos somente nesse contexto privado. O convite não abre rascunho nem transforma a mensagem em dado de cadastro ou resposta. Grupos, chat ausente/divergente e segredo inválido continuam sem convite. Especialistas existentes mantêm a orientação anterior.

Validação técnica registrada no WORKLOG; confirmação de conclusão do usuário ainda pendente. Nenhum milestone anterior é marcado por esta implementação.
