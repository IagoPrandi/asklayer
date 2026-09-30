# PRD — MVP Hackathon: Rede de Conhecimento Humano para Agentes de IA

## 1. Objetivo do MVP

Demonstrar o ciclo completo de uma consulta entre um agente de IA (via MCP) e um especialista humano, usando o Telegram como interface do especialista. O foco é provar a mecânica de comunicação e integração entre agente e humano, não a economia do produto.

## 2. Decisão de arquitetura: Telegram em vez de webapp própria

O MVP não terá interface web para especialistas. O Telegram já resolve chat, notificação push, histórico e identificação do usuário — construir isso do zero não testaria a hipótese principal do hackathon.

Isso concentra o esforço de desenvolvimento na única coisa que precisa ser provada: **um agente de IA consegue recorrer a conhecimento humano sob demanda e continuar essa interação de forma estruturada.**

Duas restrições da Telegram Bot API decorrem dessa escolha e afetam o desenho abaixo:

- Um bot não pode iniciar conversa com um usuário que nunca deu `/start` nele. Por isso, cada especialista do MVP precisa iniciar o bot manualmente antes da demo — não há como o backend "empurrar" a primeira mensagem para alguém que nunca abriu o chat.
- O roteamento de resposta para a call correta depende do especialista responder **usando reply** na mensagem original do bot (não uma mensagem solta). O Telegram inclui o `message_id` respondido no payload do webhook — é esse campo que a tabela `telegram_messages` existe para mapear.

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
  → backend resolve reply_to_message_id → call_id → expert_id
  → resposta salva em `messages`, call passa a status: answered
get_answer(call_id)
  → GET /calls/:id → mensagens do especialista ainda não retornadas ao agente
send_followup(call_id, message)
  → POST /calls/:id/messages (author: user)
  → backend envia o follow-up ao especialista via Telegram, novamente como mensagem própria para reply
  → especialista responde → mesmo caminho de webhook acima
```

## 5. Modelo de dados mínimo

**`experts`**
`id`, `name`, `specialty`, `telegram_user_id` (único)

**`calls`**
`id`, `expert_id`, `original_question`, `topic`, `status`, `created_at`
Status: `open` → `answered` → `closed`
Restrição: no MVP, um `expert_id` só pode ter **uma call em `open` por vez**. Isso simplifica o teste de concorrência do Milestone 4 e evita ambiguidade se duas mensagens chegarem próximas no tempo — a validação de reply-to já resolve o roteamento, mas essa restrição elimina uma classe inteira de bugs por engano do próprio especialista.

**`messages`**
`id`, `call_id`, `author` (`user` | `expert`), `content`, `created_at`, `delivered_to_agent` (boolean, default `false`)
O campo `delivered_to_agent` é o mecanismo de "mensagens ainda não consumidas": `get_answer` retorna as mensagens do especialista com esse campo em `false` e as marca como `true` ao retornar.

**`telegram_messages`**
`telegram_message_id`, `call_id`, `expert_id`
Preenchida a cada mensagem que o bot **envia** ao especialista (pergunta inicial ou follow-up), para que o webhook consiga resolver `reply_to_message_id → call_id` quando a resposta chegar.

## 6. Tools do MCP Server

| Tool | Ação | Retorno |
|---|---|---|
| `ask_expert(question, topic)` | Cria a call, envia a pergunta ao especialista no Telegram | `call_id`, `status` |
| `send_followup(call_id, message)` | Adiciona mensagem à call, envia follow-up no Telegram | `status` |
| `get_answer(call_id)` | Retorna mensagens do especialista com `delivered_to_agent = false` e marca como entregues | `status`, `expert`, `messages` |

## 7. Endpoints do backend

```text
POST /calls
GET  /calls/:id
POST /calls/:id/messages
POST /telegram/webhook
```

O webhook é responsável por: identificar o especialista pelo `telegram_user_id` do remetente, resolver `reply_to_message_id` para o `call_id` correspondente via `telegram_messages`, salvar a mensagem e atualizar o status da call. Uma mensagem que chega sem reply válido (não é resposta a nenhuma mensagem do bot) deve ser descartada com log — não deve gerar erro que derrube o webhook.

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
- [ ] Criar o bot e configurar webhook (aplicação precisa estar acessível publicamente durante a demo)
- [ ] Garantir que cada especialista seedado já deu `/start` no bot antes da demo
- [ ] Enviar nova Expert Call e registrar em `telegram_messages`
- [ ] Receber resposta via webhook e resolver `reply_to_message_id → call_id`
- [ ] Enviar follow-up como nova mensagem própria (para permitir novo reply)
- [ ] Descartar sem erro mensagens sem reply válido

### Milestone 4 — Integração ponta a ponta
- [ ] Consulta inicial completa: `ask_expert` → Telegram → resposta → `get_answer`
- [ ] Follow-up completo dentro da mesma call
- [ ] Duas calls simultâneas com especialistas diferentes não se misturam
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
- **Roteamento por reply**: é o único mecanismo de correlação resposta↔call. Se o especialista responder sem usar reply (mensagem solta), a resposta se perde silenciosamente a menos que o Milestone 3 trate esse caso.

## 10. Critério de sucesso

Demonstrar, sem intervenção manual no transporte de mensagens e sem mistura entre consultas simultâneas:

Agente identifica necessidade → abre Expert Call → especialista recebe no Telegram → responde → resposta retorna ao agente → agente faz follow-up → especialista responde de novo.
