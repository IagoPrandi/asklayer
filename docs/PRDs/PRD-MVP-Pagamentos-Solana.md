# PRD — MVP Hackathon: Pagamento e Liquidação em Solana


**Current interaction contract:** [PRD-07 M10](PRD-Melhoria-Interacao-Especialista-Agente.md#m10--ordinary-chat-specialist-sessions) supersedes the historical mandatory Reply, immediate answer submission and question-resend descriptions below. The revised session flow is implemented and verified locally; revised real-channel/financial validation and explicit user acceptance remain pending. Earlier checked criteria preserve their original accepted scope.

> Este documento é a evolução econômica do `PRD-MVP-Hackathon-Telegram.md` e a primeira especificação implementável derivada do modelo de `PROJETO.md`. Ele **não altera** o escopo, os milestones nem os critérios de aceitação do MVP Telegram: com pagamentos desabilitados, o comportamento daquele MVP permanece idêntico.

## 1. Objetivo do MVP

Provar, com transações reais na **devnet**, que a Solana é a camada certa para pagar especialistas humanos consultados por agentes de IA. O foco é a mecânica financeira — depósito garantido, pagamento antes da entrega, liquidação e reembolso verificáveis — e não a economia final do produto.

Este MVP é uma **prova de valor**, não o desenho ideal de `PROJETO.md`. Cada simplificação assumida está declarada na seção 2 para que nenhuma delas seja confundida com a solução definitiva.

## 2. Decisão de arquitetura: cofre próprio na Solana, escopo mínimo

### O que a Solana precisa provar

| # | Prova | Como é demonstrada | Evidência |
|---|---|---|---|
| 1 | **Fundos garantidos antes do trabalho:** a pergunta só chega ao especialista depois do depósito, e o comprador não consegue retirá-lo antes de `deadline + SETTLE_GRACE`. | `open_call` em cofre controlado pelo programa; depósito verificado on-chain antes do envio no Telegram. | Transação de depósito no explorer; teste de reembolso prematuro rejeitado. |
| 2 | **Pagamento antes da entrega:** a resposta fica retida até a liquidação estar finalizada. | Mensagem `held` até `settle` finalizado; `get_answer` não revela conteúdo retido. | Linha do tempo registrada: resposta recebida → `settle` finalizado → resposta liberada. |
| 3 | **Plataforma sem custódia livre:** nem o backend nem o executor movem o cofre fora das regras do programa. | Beneficiários, soma, prazo e reembolso impostos pelo programa. | Testes de contas falsas, beneficiário não registrado e assinante errado. |
| 4 | **Divisão e reembolso verificáveis por terceiros:** o programa recalcula a divisão e o comprador recupera o valor sem depender da plataforma depois de `deadline + SETTLE_GRACE`. | Divisão igual por maiores restos on-chain (1 a 3 beneficiários); `refund` pelo comprador após `deadline + SETTLE_GRACE`. | Script na devnet com 3 beneficiários; reembolso executado só pelo comprador. |
| 5 | **Custo e tempo compatíveis com micropagamentos globais:** pagar uma resposta de poucos dólares custa frações de centavo de taxa de rede e leva segundos. | Medição de ≥ 10 ciclos completos (milestone 8). | Tabela de latência e custo em lamports, com a ressalva de que devnet não representa a mainnet. |
| 6 | **Especialista recebe com apenas um endereço:** sem conta bancária, sem cadastro de pagamento. | Comando `/wallet` no Telegram e recibo com link da transação. | Demonstração ao vivo. |

**O que este MVP não prova:** qualidade ou veracidade de respostas, demanda ou disposição a pagar, viabilidade regulatória ou fiscal, segurança do programa com valores reais (nenhuma auditoria externa) e comportamento na mainnet. Comparações de custo e prazo com meios tradicionais de pagamento só entram no material final com fonte e data (milestone 8); este PRD não afirma números de terceiros.

### Decisões de projeto

- **D1 — Devnet e token de teste.** O ativo é um token SPL de teste com 6 decimais ("USDC de teste"), criado por script. O mint é um parâmetro de configuração: apontar para o USDC da devnet exige apenas trocar essa variável. O token próprio evita depender de limites externos de faucet durante a demo.
- **D2 — Programa de escrow próprio (Anchor).** Um repasse direto feito pelo backend seria só um meio de pagamento e exigiria custódia pela plataforma, rejeitada em `PROJETO.md`. O cofre por chamada (PDA) é o que sustenta as provas 1, 3 e 4.
- **D3 — O comprador assina o depósito; o backend assina apenas `settle` e `refund`.** O comprador do MVP é uma carteira devnet dedicada ao agente, cuja chave fica no processo MCP **stdio** da máquina do comprador, nunca no backend. O endpoint HTTP `/mcp` roda dentro do backend e, por isso, não assina depósitos: com pagamentos habilitados, `ask_expert` por esse transporte falha de forma explícita (`PAYMENT_SIGNER_UNAVAILABLE`).
- **D4 — Uma rodada paga = uma pergunta e uma resposta paga.** O fundo cobre exatamente uma pergunta. Cada follow-up abre uma nova rodada com novo cofre (milestone 7), conforme `PROJETO.md`.
- **D5 — Validade mínima e explícita.** Resposta enviada com Reply à pergunta pendente da rodada e **recebida pelo webhook até o fim da última tentativa de contato (D11)** é tratada como **válida**. Não há Answer Validation Gate (continua apenas como proposta em `PRD-MVP-Hackathon-Telegram.md`, seção 11). Isso significa que uma resposta ruim, porém roteada corretamente, é paga: o risco é aceito porque os valores são de teste e está registrado na seção 9.
- **D6 — Liquidação automática ao receber a resposta.** Com um único especialista por rodada, a janela de participação de `PROJETO.md` não se aplica. A resposta válida dispara `settle`; não existe endpoint HTTP que ordene liquidação. A primeira resposta válida **não inicia nenhum prazo**: ela apenas encerra a rodada.
- **D10 — Dois relógios, um critério de aceite.** O **prazo de resposta** de cada tentativa corre fora da cadeia e começa quando o backend envia (ou reenvia) a pergunta ao especialista; o horário de recebimento no webhook decide se a resposta chegou a tempo. O `deadline` on-chain é um **limite externo** que cobre a janela de depósito, todas as tentativas de contato e uma folga de liquidação (`SETTLE_GRACE`). Assim, uma resposta aceita a tempo não perde o pagamento só porque o `settle` finalizou depois do prazo de resposta.
- **D11 — Nova tentativa antes do reembolso.** Se nenhuma resposta chegar até o fim da janela de uma tentativa e ainda restarem tentativas, o backend reenvia a pergunta ao **mesmo especialista**, como nova mensagem própria para Reply, e abre uma nova janela. O fundo permanece no cofre e o slot do especialista continua reservado. Valor inicial: 2 tentativas (1 inicial + 1 nova). Um Reply a qualquer mensagem de tentativa da rodada, recebido até o fim da última janela, é válido: o especialista não é penalizado por responder à mensagem anterior. Esgotadas as tentativas sem resposta aceita, ou se o envio falhar, a rodada vai a reembolso. Trocar de especialista na nova tentativa exigiria beneficiários de reserva registrados em `open_call` e seleção por tema; fica fora do escopo e, se desejado, entra com o milestone 9.
- **D7 — Pagamento obrigatório quando habilitado, explícito quando não.** `PAYMENTS_ENABLED` é validado no startup. Habilitado sem toda a configuração Solana, o backend não inicia; não existe modo "tenta pagar e, se falhar, entrega mesmo assim". Desabilitado, o MVP Telegram funciona como hoje.
- **D8 — Escrow preservado como recibo.** Após `settle` ou `refund`, apenas o token account do cofre é fechado; a conta `Escrow` permanece com status e valores finais como comprovante público. O custo é o aluguel (rent) dessa conta, pago pelo comprador no depósito.
- **D9 — Toda falha fecha, nada abre.** RPC indisponível, transação não finalizada ou estado on-chain inesperado mantêm a resposta retida. A saída é sempre o reembolso, nunca a entrega sem pagamento.

### Simplificações em relação a `PROJETO.md`

| Tema | `PROJETO.md` (ideal) | Este MVP |
|---|---|---|
| Ativo | USDC real | Token de teste na devnet |
| Validade da resposta | Answer Validation Gate versionado | Reply roteado à pergunta pendente, recebido até o prazo de resposta |
| Participantes | Vários especialistas, janela de admissão | Um especialista por rodada (o programa já suporta até 3) |
| Comprador | Assinatura humana ou orçamento reutilizável | Carteira devnet do agente, limite por chamada configurado localmente |
| Fundo e taxa | Política publicada e versionada | Valores fixos de configuração |
| Executor | Isolado, com manifesto assinado | Chave única da plataforma (`authority`) assina `settle` e `refund` |
| Contestação, reputação, qualidade ponderada | Previstas, em modo de observação | Fora do escopo |
| x402, Knowledge Objects, orçamento reutilizável | Evoluções previstas | Fora do escopo |
| Governança do programa | Multisig e auditoria | Devnet, `upgrade authority` do desenvolvedor, sem auditoria |

## 3. Escopo funcional

**Dentro do escopo:**
1. O agente (via MCP stdio) abre uma consulta e deposita fundo + taxa em um cofre on-chain da rodada.
2. O backend verifica o cofre diretamente na cadeia e só então envia a pergunta ao especialista pelo Telegram, informando valor e prazo.
3. O especialista cadastra sua carteira com `/wallet` e responde com Reply.
4. A resposta fica retida; o backend liquida on-chain; só depois da finalidade a resposta é liberada ao agente, junto com o recibo.
5. Sem resposta na primeira janela, o backend faz uma nova tentativa com o mesmo especialista; esgotadas as tentativas sem resposta aceita, o comprador recebe o valor integral de volta.
6. Follow-up abre uma nova rodada paga (milestone 7).

**Fora do escopo:** mainnet, USDC real, Answer Validation Gate, contestação, reputação e pesos de qualidade, múltiplos especialistas por rodada no aplicativo (extensão opcional, milestone 9), x402, Knowledge Objects, orçamento reutilizável, criptografia de conteúdo, credenciais verificadas, KYC e obrigações regulatórias, auditoria externa, autenticação de usuários na API.

## 4. Arquitetura

```text
Agente → MCP stdio (carteira do comprador) ──► Backend (API + DB + workers) ⇄ Telegram ⇄ Especialista
              │                                       │
              │ open_call (assinado pelo comprador)   │ settle / refund (assinado pela authority)
              └──────────────►  Programa de escrow (Solana devnet)  ◄──────────┘
                                 Escrow PDA + cofre (token de teste)
                                 settle → carteira do especialista + carteira da taxa
                                 refund → comprador
```

O backend continua sendo a fonte de verdade do estado da conversa; **a cadeia é a fonte de verdade do dinheiro**. O backend nunca promove uma rodada com base no que o cliente afirma: ele lê o estado da conta `Escrow` e do cofre.

**Ciclo de uma consulta paga:**

```text
ask_expert(question, topic)
  → POST /calls { question, topic, buyerWallet }
  → call criada (awaiting_deposit) + rodada 1 + cotação (fundo, taxa, `deadline` externo on-chain, endereço do Escrow, carteira do especialista)
  → MCP confere o limite por chamada, assina open_call e envia: o comprador deposita fundo + taxa no cofre
  → POST /calls/:id/payment { signature }
  → backend lê o Escrow on-chain e verifica (programa, PDA, mint, valores, `deadline` ≥ fim da janela de depósito + todas as tentativas × prazo de resposta, beneficiário, saldo do cofre)
  → rodada funded, call passa a open; backend envia a pergunta ao especialista, grava `dispatched_at`, `dispatch_attempt = 1` e `response_deadline_at = dispatched_at + prazo de resposta`
  → especialista responde com Reply → webhook (`received_at ≤ response_deadline_at`) → resposta salva como held e rodada → settling (mesma transação do banco)
  → worker de liquidação: simula, envia settle, aguarda commitment finalized
  → payouts gravados, resposta released, rodada settled, recibo enviado ao especialista
get_answer(call_id)
  → status, payment e somente mensagens released; enquanto settling, messages vazio, sem prévia
Sem resposta aceita até `response_deadline_at` e `dispatch_attempt < max_dispatch_attempts`
  → worker reenvia a pergunta ao mesmo especialista (nova mensagem para Reply, mesma pergunta de domínio), incrementa `dispatch_attempt` e define novo `response_deadline_at`; a rodada continua funded
Sem resposta aceita após a última tentativa (ou falha ao reenviar)
  → worker de reembolso envia refund (authority); se falhar, o comprador pode chamar refund sozinho após `deadline + SETTLE_GRACE`
  → rodada refunded; a call volta ao estado anterior (rodada 1: closed; rodada ≥ 2: answered)
```

**Máquina de estados da rodada** (`call_escrows.status`):

```text
awaiting_deposit → funded → settling → settled
funded → funded                                    (janela vencida sem resposta e tentativas restantes: reenvio, `dispatch_attempt + 1`)
awaiting_deposit → unfunded_expired            (depósito não chegou na janela; nada on-chain a devolver)
awaiting_deposit | funded → refunding → refunded   (última tentativa sem resposta aceita, falha de envio, depósito divergente ou rodada cancelada)
settling → settle_failed → refunding → refunded    (tentativas de liquidação esgotadas; resposta continua retida)
```

Transições são idempotentes e protegidas por `SELECT … FOR UPDATE SKIP LOCKED`. A idempotência financeira é garantida pelo programa: um segundo `settle` ou `refund` falha porque o status on-chain já não é `Open`. Antes de reenviar qualquer transação, o worker lê o `Escrow` e reconcilia, em vez de assumir que a tentativa anterior falhou.

### Parâmetros iniciais (configuráveis, a validar)

| Parâmetro | Valor inicial | Observação |
|---|---|---|
| Fundo da rodada | 5,00 (5 000 000 unidades) | Fixo por configuração, hipótese comercial. |
| Taxa da plataforma | 0,50 (500 000 unidades) | Cobrada somente em `settle`. |
| Prazo de resposta | 15 min por tentativa | Corre fora da cadeia, a partir de cada envio ou reenvio. |
| Tentativas de contato | 2 (1 inicial + 1 nova) | Mesmo especialista; o fundo permanece no cofre entre tentativas. |
| Janela de depósito | 2 min | Reserva o slot do especialista enquanto a rodada espera o depósito. |
| `deadline` on-chain | cotação + janela de depósito + tentativas × prazo de resposta | Limite externo gravado em `open_call`; o backend rejeita valor menor que o necessário. |
| `SETTLE_GRACE` | 5 min (constante do programa) | Folga em que `settle` ainda é aceito e antes de o comprador poder se reembolsar sozinho. |
| Prazo máximo aceito pelo programa | 24 h | Evita imobilização indefinida do comprador. |
| Beneficiários por rodada | 1 no aplicativo; até 3 no programa | |
| Commitment | `confirmed` para depósito; `finalized` para liberar resposta | Depósito só custa tempo do especialista; liberar sem finalidade arriscaria entregar sem pagar. |
| Tentativas de liquidação (`settle`) | 5, com backoff | Esgotadas, a rodada vai a `settle_failed`. |

## 5. Modelo de dados mínimo

Valores monetários são `bigint` em unidades mínimas do token. Endereços são base58 validados (32 bytes).

**`experts`** (acréscimo): `wallet_address` (nullable), `wallet_updated_at`.

**`calls`** (acréscimo): novo status `awaiting_deposit`, que passa a integrar o índice parcial de "uma call ativa por especialista" (hoje restrito a `open`). A migração do tipo enum e a do índice precisam ser separadas, pois um valor recém-adicionado a um enum não pode ser usado na mesma transação.

**`call_escrows`**
`id`, `call_id`, `round`, `question_message_id`, `buyer_wallet`, `expert_wallet` (cópia no momento da cotação), `escrow_address`, `fund_amount`, `fee_amount`, `deadline_at` (limite externo lido da cadeia), `deposit_expires_at`, `dispatched_at` (primeiro envio), `dispatch_attempt`, `max_dispatch_attempts`, `response_deadline_at` (fim da tentativa corrente), `status`, `open_tx_signature`, `settle_tx_signature`, `refund_tx_signature`, `settle_attempts`, `last_error` (código curto, sem dados sensíveis), `created_at`, `updated_at`.
Restrições: `UNIQUE (call_id, round)`, `UNIQUE (escrow_address)` e índice parcial único em `buyer_wallet` para status não terminais (`awaiting_deposit`, `funded`, `settling`): **um comprador mantém uma rodada ativa por vez**, como pede `PROJETO.md`.

**`payouts`**
`escrow_id`, `expert_id`, `wallet_address`, `amount`, `message_id` (resposta paga). Chave primária `(escrow_id, expert_id)`. Existe desde já para que o recibo e a extensão de múltiplos especialistas usem a mesma estrutura.

**`messages`** (acréscimo): `release_status` (`not_required` | `held` | `released`, padrão `not_required`).
Respostas históricas e chamadas sem pagamento ficam `not_required` e continuam seguindo o contrato atual. `release_status` é independente de `delivered_to_agent`: o primeiro diz se a resposta **pode** ser vista; o segundo, se já foi consumida. Quando o Answer Validation Gate de `PRD-MVP-Hackathon-Telegram.md` (seção 11) for implementado, `held` será substituído pelos estados de validação.

Cada tentativa de contato gera uma nova mensagem do bot em `telegram_messages`, apontando para a mesma pergunta de domínio (`source_message_id`); um Reply a qualquer uma delas, recebido até o fim da última tentativa, é aceito. O reenvio é idempotente por rodada e tentativa.

Uma resposta recebida depois do fim da última tentativa (`response_deadline_at`), ou para uma rodada já liquidada ou reembolsada, não é registrada como resposta. O webhook segue o caminho `ignored_*` já existente, registra o motivo no log e envia uma orientação em inglês ao especialista, idempotente por `update_id`.

## 6. Programa on-chain

Anchor, versões fixadas e registradas no `WORKLOG.md`. Código em `programs/askhuman_escrow/`. Tipos de conta do Anchor e derivação por PDA para toda conta confiável; nenhuma conta passada pelo chamador é aceita sem verificação de dono, mint e derivação.

**Contas**
- `Config` (PDA único, criado uma vez pelo implantador): `authority`, `fee_recipient`, `mint`. O comprador não escolhe quem assina `settle`, quem recebe a taxa nem o ativo.
- `Escrow` (PDA `["escrow", call_id, round]`): `buyer`, `call_id`, `round`, `fund`, `fee`, `deadline` (limite externo), `experts` (1 a 3), `status` (`Open` | `Settled` | `Refunded`), valores finais e `closed_at`.
- Cofre: token account de propriedade do `Escrow` PDA.

**Instruções**

| Instrução | Quem assina | Regras |
|---|---|---|
| `initialize_config` | Implantador | Uma única vez. |
| `open_call(call_id, round, fund, fee, deadline, experts)` | Comprador | Mint igual ao da `Config`; `fund ≥` número de beneficiários; beneficiários únicos; `deadline` no futuro e ≤ prazo máximo (o backend confere separadamente se ele cobre depósito, todas as tentativas e a folga); transfere `fund + fee` para o cofre. |
| `settle(valid_experts)` | `authority` | Status `Open`; `now ≤ deadline + SETTLE_GRACE`; lista não vazia, sem duplicatas e contida nos beneficiários registrados; paga `fund` dividido igualmente com maiores restos (resto distribuído na ordem do registro); paga `fee` a `fee_recipient`; devolve qualquer excedente ao comprador; fecha o cofre; marca `Settled`. |
| `refund` | `authority` a qualquer momento enquanto `Open`; comprador somente após `deadline + SETTLE_GRACE` | Devolve todo o saldo ao comprador, sem taxa; fecha o cofre; marca `Refunded`. |

**Invariantes verificadas por teste:** conservação (o que entra no cofre é igual ao que sai); cada rodada liquida ou reembolsa no máximo uma vez; destinatários limitados a beneficiários registrados, `fee_recipient` e comprador; só a `authority` liquida; o comprador não retira antes de `deadline + SETTLE_GRACE`; `settle` é impossível depois desse limite e possível durante a folga; a soma da divisão é exatamente o fundo; a taxa só é paga em `settle`; contas falsas (dono, mint, ATA ou PDA incorretos) são rejeitadas.

A divisão é uma função pura com **vetores de teste compartilhados** entre o programa e o backend (`programs/askhuman_escrow/tests/vectors/`). O backend a usa apenas para prévia e recibo; o programa é a autoridade que recalcula.

**O que o programa não garante:** a decisão de quais respostas são válidas continua da plataforma (D5). A `authority` pode liquidar para os beneficiários registrados ou reembolsar a qualquer momento enquanto a rodada está `Open`; esse poder é uma suposição de confiança declarada, não um erro.

Na liquidação, o backend inclui uma instrução idempotente de criação do token account do especialista, com a `authority` como pagadora. Esse custo (aluguel de uma conta de token, em torno de 0,002 SOL) não é recuperável pela plataforma e entra na tabela de custos do milestone 8.

## 7. Contratos de API e MCP

```text
POST /calls                  { question, topic, buyerWallet, expertId? } → cotação (com pagamentos habilitados)
GET  /calls/:id              → call, payment e mensagens released
POST /calls/:id/messages     → em call paga, abre nova rodada e devolve nova cotação (milestone 7)
POST /calls/:id/payment      { signature } → verifica o Escrow on-chain; idempotente
POST /telegram/webhook       → inclui o comando /wallet
```

Nenhum endpoint dispara `settle` ou `refund`. `POST /calls/:id/payment` apenas pede ao backend que releia a cadeia, então repetir ou forjar a chamada não altera dinheiro.

**Tools do MCP (stdio)**

| Tool | Mudança |
|---|---|
| `get_consultation_context()` | Expõe especialidades, disponibilidade, preço fixo, prazos, custos de SOL separados e orçamento geral para planejar a consulta. |
| `start_session(objective, budgetAmount, maxWaitSeconds, requestId)` | Reserva a parcela autorizada pelo usuário dentro do teto geral persistente `ASKHUMAN_TOTAL_BUDGET`, sem depositar tokens. |
| `get_session(sessionId)` / `end_session(sessionId)` | Consulta gastos sem consumir respostas / encerra novos gastos e libera apenas a autorização não comprometida. |
| `ask_expert(question, topic, sessionId?, requestId?, expertId?)` | Em modo pago exige sessão e operação idempotente, reserva o custo e registra a intenção antes do depósito. Retorna `callId`, `status` e `payment`, incluindo sessão, orçamento e recibo. |
| `send_followup(callId, message, sessionId?, requestId?)` | Em call paga abre uma nova rodada dentro do orçamento autorizado; o lembrete automático da mesma rodada não cria uma cobrança. |
| `get_answer(call_id)` | Retorna `payment` (`status`, `dispatchAttempt`, `maxDispatchAttempts`, `responseDeadlineAt`, `settleSignature`, `explorerUrl`) e apenas mensagens `released`. Com a rodada em `settling`, `messages` vem vazio e `payment.status` explica a retenção. |

A retenção é aplicada na camada de serviço, antes da serialização: o conteúdo retido não pode aparecer em `structuredContent`, no espelho em texto do resultado MCP, em logs, nem por tamanho ou prévia.

**Mensagens ao especialista (inglês).** A pergunta informa valor e o prazo de resposta, contado a partir do envio, por exemplo: `Reward: 5.00 test USDC (devnet). Reply within 15 minutes.`, mantendo a instrução de usar **Reply**. O recibo informa valor, pergunta respondida e link da transação. A nova tentativa é enviada como mensagem própria, com o mesmo valor, o novo prazo e a instrução de Reply, identificada como lembrete: `Reminder: this question is still open.` Há avisos específicos para carteira ausente, prazo expirado e rodada reembolsada.

## 8. Milestones

As camadas vão da mais simples e independente à mais complexa. Cada milestone entrega algo demonstrável e reduz o risco do seguinte.

### Milestone 1 — Fundação: carteiras, token de teste e trilho de pagamento
Sem programa e sem backend. Mostra o trilho e elimina cedo o maior risco de ambiente.
- [x] Validar toolchain Solana + Anchor. O Rust já existe na máquina; Solana CLI e Anchor não, e o WSL tem apenas a distribuição do Docker Desktop. Provisionar WSL2 com Ubuntu **ou** um container de build, o que funcionar primeiro; critério: `anchor build` verde
- [x] Configuração de rede com RPC configurável e **guarda contra mainnet**: o startup recusa cluster que não seja devnet ou localnet e confere o genesis hash do RPC
- [x] Script de bootstrap: gera chaves separadas por papel (implantador, `authority`, destinatário da taxa, comprador) fora do repositório, pede airdrop de SOL, cria o mint de teste e financia o comprador
- [x] Script de transferência direta comprador → carteira de especialista, registrando assinatura, taxa em lamports e latência (linha de base do trilho)
- [x] Chaves em caminhos ignorados pelo Git; `.env.example` sem valores reais; documentação de que são chaves exclusivas de devnet

### Milestone 2 — Domínio de pagamento e retenção da resposta (off-chain)
Sem Solana. Toda a lógica de negócio é testada contra uma porta de pagamento falsa.
- [x] Migrações: `experts.wallet_address`, `calls.awaiting_deposit` (enum e índice em migrações separadas), `call_escrows`, `payouts`, `messages.release_status`
- [x] `PAYMENTS_ENABLED` e parâmetros da seção 4, validados no startup; desabilitado preserva o MVP Telegram
- [x] Porta `PaymentGateway`; implementação falsa **somente nos testes** e nunca selecionável por configuração de produção
- [x] Máquina de estados da rodada com transições idempotentes e testes de dupla liquidação, reembolso concorrente e retomada após queda
- [x] Função pura de divisão por maiores restos com vetores de teste compartilhados
- [x] Retenção: resposta nasce `held`; `get_answer` só devolve `released`; nenhum vazamento por conteúdo, tamanho ou espelho em texto
- [x] Modelo de tentativas (`dispatch_attempt`, `max_dispatch_attempts`) com a transição `funded → funded` idempotente por rodada e tentativa, coberta por testes
- [x] Expiração: janela de depósito libera o slot do especialista; resposta recebida depois de `response_deadline_at` ou de rodada encerrada não é registrada; o horário de recebimento no webhook é o critério
- [x] `send_followup` em call paga retorna erro explícito até o milestone 7
- [x] Regressão do MVP Telegram com `PAYMENTS_ENABLED=false`

### Milestone 3 — Programa de escrow
A camada de maior risco técnico, isolada do backend.
- [x] Projeto Anchor com versões fixadas e `initialize_config`, `open_call`, `settle`, `refund` e eventos
- [x] Testes com LiteSVM cobrindo todas as invariantes da seção 6, incluindo divisão para 1, 2 e 3 beneficiários com os vetores compartilhados
- [x] Revisão com o checklist `security.md` da skill Solana e com o `solana-vulnerability-scanner`; achados registrados com decisão
- [x] Deploy na devnet, `program ID` registrado e cliente TypeScript gerado a partir do IDL
- [x] Script na devnet: `open_call` → `settle` com 3 beneficiários e `open_call` → `refund` pelo comprador após `deadline + SETTLE_GRACE`, com assinaturas no `WORKLOG.md`; incluir `settle` dentro da folga (aceito) e depois dela (rejeitado)

### Milestone 4 — Backend integrado à Solana

**Scope change (2026-10-24):** [PRD-07 M10](PRD-Melhoria-Interacao-Especialista-Agente.md) replaces mandatory Reply, immediate submission and D11 question resends with a private answer draft, explicit confirmation within the original response window, and two reminders at 50%/80%. Window expiry ends collection and starts existing refund reconciliation; accepted answers still settle after session closure and stay held until finality. On-chain deadlines, prices, authorizations and settlement/refund proof remain unchanged. Reason: the user's requested interaction structure. Original acceptance is preserved; revised synthetic and real financial verification/acceptance are tracked separately in M10. Evidence/criteria/impact: session integration tests and WORKLOG, "Improve specialist session conversation".
- [x] `SolanaEscrowGateway`: PDAs, cotação, leitura e verificação do `Escrow` e do cofre, simulação antes de enviar
- [x] `POST /calls` devolve cotação; `POST /calls/:id/payment` verifica a cadeia e só então promove a rodada, enviando a pergunta ao especialista de forma idempotente
- [x] Worker de liquidação: `SKIP LOCKED`, `finalized`, retentativas limitadas com backoff e reconciliação pela leitura da cadeia
- [x] Registrar `dispatched_at` e `response_deadline_at` no envio e validar que o `deadline` on-chain cobre depósito, todas as tentativas e folga
- [x] Teste de corrida: resposta recebida no último segundo do prazo de resposta é liquidada dentro da folga; resposta recebida um segundo depois é rejeitada
- [x] Worker de tentativas e reembolso, sob o mesmo lock do webhook: `response_deadline_at` vencido sem resposta aceita reenvia a pergunta enquanto restarem tentativas; sem tentativas restantes ou com falha de envio, dispara `refund`; falha do reembolso mantém a rodada elegível ao reembolso do comprador
- [x] Testes: Reply à mensagem da tentativa 1 durante a janela da tentativa 2 é aceito; sem resposta após as duas tentativas a rodada é reembolsada; retry do worker não duplica o reenvio; reenvio concorrente com a chegada de uma resposta resulta em uma única decisão
- [x] Liberação da resposta somente depois do `settle` finalizado e dos `payouts` gravados
- [x] Testes de integração em validador local ou devnet, incluindo RPC indisponível, transação expirada, depósito divergente e SOL insuficiente na `authority`
- [x] Logs sem segredos e métricas por etapa: depósito confirmado, `settle` enviado, `settle` finalizado

### Milestone 5 — Comprador no MCP
- [x] MCP stdio carrega a chave do comprador por caminho configurado, restrita à devnet, e aplica `ASKHUMAN_MAX_SPEND_PER_CALL`
- [x] `ask_expert` com cotação, assinatura de `open_call`, confirmação no backend e retorno com `payment`
- [x] `get_answer` com `payment` e somente mensagens `released`
- [x] `/mcp` HTTP falha com `PAYMENT_SIGNER_UNAVAILABLE` quando pagamentos estão habilitados; `.codex/config.toml` migrado para stdio
- [x] Comando `solana:refund` para o comprador reaver o valor depois de `deadline + SETTLE_GRACE` **sem o backend** (prova 4)
- [x] Validação com Codex CLI via stdio. Claude Desktop segue adiado, como no MVP Telegram

### Milestone 6 — Especialista no Telegram

**Scope change (2026-10-24):** [PRD-07 M10](PRD-Melhoria-Interacao-Especialista-Agente.md) replaces mandatory Reply, immediate submission and D11 question resends with a private answer draft, explicit confirmation within the original response window, and two reminders at 50%/80%. Window expiry ends collection and starts existing refund reconciliation; accepted answers still settle after session closure and stay held until finality. On-chain deadlines, prices, authorizations and settlement/refund proof remain unchanged. Reason: the user's requested interaction structure. Original acceptance is preserved; revised synthetic and real financial verification/acceptance are tracked separately in M10. Evidence/criteria/impact: session integration tests and WORKLOG, "Improve specialist session conversation".
- [x] `/wallet <address>` valida o endereço e o associa ao especialista autenticado pelo Telegram ID; trocar a carteira não afeta rodadas já cotadas
- [x] Chamada recusada com `EXPERT_WALLET_MISSING` para especialista sem carteira
- [x] Pergunta com valor e prazo de resposta, mantendo a instrução de Reply
- [x] Lembrete da nova tentativa em inglês, enviado como mensagem própria e idempotente por rodada e tentativa
- [x] Recibo após a liquidação, com link da transação no explorer da devnet
- [x] Avisos de prazo expirado e rodada reembolsada, idempotentes por rodada
- [x] Resposta tardia ou para rodada encerrada recebe orientação, sem ser registrada

### Milestone 7 — Rodadas pagas (follow-up)
- [x] Follow-up em call paga cria a rodada `n + 1` com nova cotação e novo cofre; só chega ao especialista depois do depósito
- [x] `send_followup` no MCP assina o novo depósito dentro do mesmo limite por chamada
- [x] Cada resposta fica ligada à rodada e à pergunta respondida; pagamentos de rodadas diferentes não se misturam
- [x] Rodada ≥ 2 usa o mesmo modelo de tentativas; expirada ou reembolsada, devolve a call ao estado `answered`
- [x] Teste de duas rodadas consecutivas com dois cofres e duas liquidações

### Milestone 8 — Prova de valor e demo
- [x] Execução de ≥ 10 ciclos completos na devnet, registrando mediana e pior caso de latência (resposta recebida → finalizado), taxa de rede em lamports, custo de criação de conta de token e taxa de sucesso
- [x] Tratamento e mensagens para: sem SOL, sem tokens de teste, RPC indisponível, especialista sem carteira, rodada expirada
- [x] Modelo de ameaças e riscos residuais revisados; verificações de segredos, dependências e análise estática executadas ou, quando a ferramenta não existir, a ausência registrada no `WORKLOG.md`
- [x] Regressão final do MVP Telegram com pagamentos desabilitados

### Milestone 9 — Extensão opcional: fundo compartilhado entre 2–3 especialistas
Fora do caminho crítico. Só deve ser iniciada se houver pelo menos dois especialistas humanos reais disponíveis, restrição que já adiou o teste de chamadas simultâneas no MVP Telegram.
- [ ] Desenho detalhado em PRD próprio antes da implementação: modelo `call_experts`, janela de participação e momento do `settle` (no fechamento da janela, e não na primeira resposta)
- [ ] Liquidação com divisão igual entre respostas válidas, recalculada on-chain (já suportada pelo programa desde o milestone 3)
- [ ] Recibo por especialista e tratamento de quem não respondeu

## 9. Riscos técnicos a validar cedo

- **Toolchain no Windows:** Anchor e Solana CLI não estão instalados e o WSL não tem Ubuntu. O milestone 1 valida isso antes de qualquer código de programa; sem `anchor build` verde, o milestone 3 não começa.
- **Limites de RPC e airdrop da devnet:** o RPC público e o airdrop têm limites externos. Usar um RPC configurável e financiar as carteiras com antecedência; o bootstrap deve falhar de forma explícita quando o airdrop for recusado.
- **Qualidade da resposta paga (D5):** uma resposta ruim, porém roteada por Reply, é paga. Mitigado apenas por especialistas conhecidos e valores de teste; a solução é o Answer Validation Gate, em PRD próprio.
- **Falha de infraestrutura contra o especialista:** a folga de liquidação cobre atrasos normais, mas se `settle` ainda falhar até `deadline + SETTLE_GRACE`, a rodada pode ser reembolsada ao comprador mesmo com resposta aceita. É o comportamento fail-closed escolhido; a plataforma assume o risco reputacional.
- **Transporte MCP:** o fluxo pago exige stdio. Quem usar apenas o HTTP `/mcp` receberá erro explícito, não um modo sem pagamento.
- **Reserva de slot sem autenticação:** a API não tem autenticação (premissa herdada do MVP) e `awaiting_deposit` reserva o especialista por 2 minutos. Um cliente local malicioso poderia segurar slots; a API continua restrita à interface local.
- **Confiança em um único RPC:** a verificação de depósito e de finalidade depende de um provedor. É um risco residual aceito na devnet.
- **Slot do especialista retido por mais tempo:** com duas tentativas, o especialista fica reservado por até a janela de depósito mais 30 min. O custo é aceito; o número de tentativas é limitado e configurável, e o lembrete é enviado uma única vez.
- **Aluguel de contas:** a primeira liquidação para um especialista cria um token account pago pela plataforma. É um custo real da Solana e precisa constar na prova 5.

## 10. Modelo de ameaças resumido

**Ativos:** fundos dos cofres, chaves (`authority`, comprador, implantador), conteúdo das respostas retidas, disponibilidade dos especialistas.
**Atores:** comprador/agente, especialista, plataforma (backend e `authority`), atacante externo, operador do RPC.
**Fronteiras de confiança:** agente → MCP → API; API → banco; API → RPC; programa → token program; Telegram → webhook.

| Ameaça | Mitigação |
|---|---|
| Comprador esvazia a carteira ou desiste depois do início | Valor em cofre do programa; `refund` do comprador só depois de `deadline + SETTLE_GRACE` |
| Conta `Escrow` falsa apresentada como depósito | Backend verifica dono, PDA derivado de `(call_id, round)`, discriminador, mint, valores e beneficiários; falha fecha |
| Chave da `authority` comprometida | Só liquida para beneficiários registrados e `fee_recipient`, com divisão fixada pelo programa; chave exclusiva de devnet, fora do repositório, com logs redigidos |
| Liquidação ou reembolso duplicado | Status on-chain, chaves únicas no banco e reconciliação antes de reenviar |
| Troca de carteira do especialista para desviar pagamento | Carteira copiada na cotação e registrada no `Escrow`; `/wallet` só vale para rodadas futuras. Risco residual: conta de Telegram comprometida |
| Resposta vaza antes do pagamento | Retenção na camada de serviço; testes cobrem `structuredContent`, espelho em texto e logs |
| Agente gasta além do limite | Teto geral acumulado e orçamento por sessão, reservas persistentes e locks antes do depósito, uma rodada ativa por comprador e guarda contra mainnet. A proteção depende da base preservada e da configuração local; não limita gastos externos à integração. |
| Corrida entre `settle` e `refund` | Webhook e worker de reembolso disputam o mesmo lock da rodada; on-chain, status e limites são verificados pelo programa e apenas uma transação vence; a folga evita perder resposta aceita a tempo |
| Vazamento de chaves | Chaves por papel, fora do repositório, referenciadas por caminho; varredura de segredos antes do merge |

**Suposições:** a plataforma decide a validade; o RPC responde com honestidade; a devnet pode ser reiniciada sem aviso. **Riscos residuais** ficam registrados no `WORKLOG.md`, com responsável e data de revisão.

## 11. Critério de sucesso

Demonstrar, com transações reais na devnet e sem intervenção manual no transporte de mensagens nem na liquidação:

Agente abre uma Expert Call e deposita fundo + taxa no cofre → o especialista recebe a pergunta com valor e prazo → responde → o backend retém, liquida on-chain e aguarda a finalidade → o especialista recebe o recibo e o agente recebe a resposta atribuída com o comprovante → um follow-up repete o ciclo com novo cofre.

E, no cenário alternativo: sem resposta aceita depois da nova tentativa, o comprador recupera o valor integral, inclusive sem o backend, depois de `deadline + SETTLE_GRACE`.

Critérios mensuráveis:
- nenhuma resposta liberada antes de `settle` finalizado, em todos os ciclos medidos;
- conservação de fundos verificada em todos os cofres criados na demo;
- terceiros reproduzem a trilha apenas com endereços públicos (comprador, `Escrow`, assinaturas de depósito e liquidação);
- medições do milestone 8 publicadas com a ressalva de que a devnet não representa a mainnet.

## 12. Próximos passos fora desta fase

Answer Validation Gate (`PRD-MVP-Hackathon-Telegram.md`, seção 11); fundo compartilhado e janela de participação (milestone 9 e `PROJETO.md`); orçamento reutilizável do agente; x402 `exact` para Knowledge Objects; USDC real e mainnet, que exigem auditoria do programa, multisig para a `upgrade authority`, executor isolado e revisão regulatória.

Nenhum item acima ou da seção 8 deve ser marcado como concluído antes da implementação, da verificação e da confirmação do usuário.

## 13. Consultation planning and persistent application budgets

This authorized application evolution replaces the original per-deposit spending policy; existing checked milestones remain historical acceptance evidence. It does not introduce the future reusable on-chain budget account, change escrow bytecode, or extend authorization to mainnet.

The MCP client must understand the user objective, clarify costly ambiguity, reformulate precise questions, discover exact eligible experts and current fixed prices, and obtain an explicit budget and waiting allowance for the request. It allocates paid rounds incrementally by expected information gain, uses follow-ups for the same expert and a selected different expert for independent perspectives, and stops when evidence is sufficient or money/time is exhausted. Paid/routed answers are not automatically true or medically certified.

ASKHUMAN_TOTAL_BUDGET is cumulative across sessions for a wallet in the retained cluster/program/mint environment. The user renews it only through local configuration; increases preserve spending history. Both backend and buyer must agree. A session reserves a user-authorized portion of available general authorization; each initial question and follow-up reserves fund plus platform fee inside that session. SOL costs are disclosed separately. Only finalized settlement is spent, only verified refund/unused expiry releases round commitments, and closing a session releases only unused allowance. Lowered ceilings block new work but keep recovery running.

Migration 009 preserves prior rounds as needing chain reconciliation before spending can resume. Stable operation UUIDs prevent duplicate sessions/quotes on retries. Deposit intent (signature and block validity) is saved before broadcasting; reported validity never alone proves that authorization can be released. Expired quotes remain committed until the finalized program deadline and verified escrow absence, or a verified finalized refund. Independent accounting history cannot disappear through ordinary call deletion.

New MCP tools: get_consultation_context, start_session, get_session, end_session and stop_responses. Paid ask_expert/send_followup require sessionId and requestId; ask_expert optionally selects expertId. Payment results include their session and current accounting in both structured and text representations. Session reads never consume answers. The free mode is preserved, with explicit early interruption available through stop_responses.

Human polling uses 30-second intervals; settlement polling uses 5-second intervals, within the session's agreed waitUntil. The user can interrupt response collection before the window ends through stop_responses for a call, or end_session for all pending rounds financed by that session. These operations block subsequent answers and reminders, preserve answers accepted before interruption and retain pending financial commitments. Stopping polling alone does not interrupt backend attempts. Ending collection does not cancel escrow, immediately refund money, or guarantee autonomous client resumption. New spending after the waiting allowance requires another explicitly authorized session. Individual answer availability already occurs after finalized settlement, independently of the response-window end, and remains unchanged.

### Acceptance checklist - pending user confirmation

- [ ] Exact expert/price/window discovery and objective-driven MCP question preparation.
- [ ] Persistent cumulative and per-session limits, concurrent reservation safety and local-only renewal.
- [ ] Stable operation IDs, recorded deposit intents, recovery across restart and conservative historical reconciliation.
- [ ] Correct attribution of initial/new/follow-up rounds to their financing sessions, including finality/refunds and closure with pending work.
- [ ] Waiting and reporting instructions, simulated conversation review, free-mode regression and real local-validator verification.
- [ ] Early response interruption through MCP/API, no subsequent replies/reminders, accepted-answer preservation, race safety and conservative refund/late-deposit recovery.

See README for public endpoint/input contracts and WORKLOG for validation evidence. No item is complete until the user confirms it.

## 14. Real-test startup automation

The authorized local launcher (`npm run test:live`) reduces repeated startup to one command plus opening Codex. It reuses configured devnet identities and explicit budgets, prepares PostgreSQL/build/migrations/seed, verifies or starts the loopback API, repairs MCP cwd, checks stdio tools, and registers a temporary authenticated Telegram webhook through restricted public ingress. It never requests new deposits or creates consultation sessions during startup. The existing backend worker can reconcile and settle/refund previously funded rounds when the API starts. Missing settings, inconsistent backend configuration and infrastructure failures remain explicit. First-time specialist enrollment and financial authorization remain human actions. Cleanup preserves the database and any reused API, and never reports service shutdown as escrow cancellation or refund.

- [ ] Local live-test launcher, restricted webhook ingress, preflight and documented lifecycle verified and accepted by the user.
