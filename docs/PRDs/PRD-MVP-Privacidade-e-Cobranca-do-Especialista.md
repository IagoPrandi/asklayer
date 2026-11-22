# PRD — MVP Hackathon: Identidade Paga e Cobrança Opcional do Especialista

> Este documento evolui `PRD-MVP-Hackathon-Telegram.md` e `PRD-MVP-Pagamentos-Solana.md` e implementa o controle do especialista descrito em `PROJETO.md` (seção "Identidade e cobrança sob controle do especialista"). Ele **não altera** os milestones nem os critérios de aceitação já concluídos nesses PRDs. Onde houver conflito, **este PRD prevalece** apenas sobre os pontos listados na seção 2 ("Pontos dos PRDs anteriores que mudam"): exposição de nome do especialista, obrigatoriedade global de cobrança e preço único por especialista. Todo o restante (cofre, `settle`, `refund`, retenção, tentativas, orçamentos, programa on-chain) permanece como especificado.

## 1. Objetivo do MVP

Dar ao especialista controle sobre duas decisões que hoje são da plataforma:

1. **Quem ele é para o agente de IA.** Todo especialista é **anônimo** por padrão e **não pode** expor nome ou contato por conta própria. Para controlar a divulgação, ele **paga uma janela de identidade**: durante um período fixo ele fica **não anônimo** e pode alterar livremente o que o agente vê (ocultar de novo, mostrar só o nome, mostrar nome e contato). Terminado o período, volta a ser anônimo e as escolhas são apagadas.
2. **Se ele cobra pela resposta.** O especialista escolhe, sem custo, responder de graça ou com pagamento em escrow.

As escolhas valem **globalmente** e podem ser **sobrescritas para a chamada atual** (Expert Call). Este MVP prova que o controle é real e verificável: o dado protegido não aparece em nenhuma saída do MCP, da API ou dos logs sem uma janela paga e ativa, o pagamento da janela é verificado na cadeia, o retorno ao anonimato acontece sozinho e uma resposta gratuita nunca passa pelo caminho financeiro das rodadas pagas.

Este MVP **não** introduz preço de resposta definido pelo especialista, verificação de identidade, reputação ou licenciamento. Cada simplificação está na seção 2.

## 2. Decisão de arquitetura: preferências na camada de serviço e janela de identidade paga na devnet

### O que precisa ser provado

| # | Prova | Como é demonstrada | Evidência |
|---|---|---|---|
| 1 | **Anônimo por padrão e sem janela:** nome e contato não aparecem em nenhuma saída do MCP, da API ou dos logs. | Redação aplicada na camada de serviço, antes da serialização. | Testes sobre `structuredContent`, espelho em texto, corpo HTTP, mensagens de erro e logs. |
| 2 | **Só a janela paga libera o controle:** sem janela ativa, `/identity` é recusado; com janela ativa, o especialista altera livremente. | Resolução da identidade efetiva exige janela ativa. | Testes de comando sem janela, com janela e depois do fim dela. |
| 3 | **O pagamento da janela é montado pela plataforma e verificado na cadeia:** valor, token e destino são definidos automaticamente, nunca pelo especialista; a transação é atômica e, se não der certo, nada se move e nenhuma janela é aberta. | `/unlock` gera um pedido de pagamento (Solana Pay) com a transação pronta; o especialista só assina; o backend confirma a transação finalizada. | Transação na devnet; testes de pedido repetido, expirado, origem diferente da carteira cadastrada, transação falha ou alterada. |
| 4 | **O retorno ao anonimato é automático e não depende de um worker:** passado o fim da janela, nenhuma leitura devolve nome ou contato. | Janela ativa é checada em cada leitura (relógio do banco); a expiração é depois materializada e as escolhas são apagadas. | Teste com relógio avançado e worker parado. |
| 5 | **Consentimento rastreável:** cada pagamento, mudança e expiração tem autor, escopo, valor e horário. | Tabela de eventos append-only, idempotente por `update_id`. | Consulta ao histórico em teste de ponta a ponta. |
| 6 | **Cobrança opcional sem quebrar o modelo financeiro:** rodada paga mantém cofre, retenção e liquidação; rodada gratuita não toca em nenhum deles. | Modo da rodada fixado na cotação. | Chamada mista (paga, gratuita, paga) com dois cofres e nenhuma retenção na rodada gratuita. |
| 7 | **Mudança de preferência não afeta dinheiro já comprometido:** rodada cotada mantém o modo e o preço. | Snapshot na cotação, sob o mesmo lock do especialista. | Teste de corrida entre `/charge off` e cotação concorrente. |

**O que este MVP não prova:** que a identidade revelada é verdadeira (o nome é cadastrado pela plataforma e o contato é declarado pelo especialista, sem verificação), anonimato forte na cadeia (a carteira do especialista é pública nas rodadas pagas e no pagamento da janela), viabilidade comercial do preço da janela, ou qualquer garantia de qualidade em respostas gratuitas.

**Evolução de cadastro em 2026-10-06:** o especialista também pode declarar nome, especialidade, formação, e-mail e telefone pelo chat privado com `/register`, conforme seção 12 de `PRD-MVP-Hackathon-Telegram.md`. Formação, e-mail e telefone ficam no perfil privado e não entram na projeção pública. O contato de divulgação continua separado, configurado por `/contact`; cadastro não abre janela nem muda preferências existentes. Nome autodeclarado também não é identidade verificada. Milestones de privacidade e contratos financeiros permanecem inalterados.

### Decisões de projeto

- **D1 — Anonimato por padrão e sem janela.** Sem janela ativa, a identidade efetiva é sempre `hidden`: o agente vê somente alias e especialidade. Nenhum especialista existente é exposto por migração.
- **D2 — Três níveis de divulgação, só dentro da janela.** `hidden`, `name` (alias, nome, especialidade) e `name_and_contact`. O contato nunca é exposto sem o nome. O Telegram ID nunca é exposto em nenhum nível.
- **D3 — Contato é um campo novo, opcional, informado pelo especialista.** Cadastrado por `/contact`, em formato restrito (e-mail, URL `https` ou `@usuário`). Cadastrar ou remover o contato é gratuito e **não** expõe nada por si só.
- **D4 — Alias estável, anônimo e legível.** Cada especialista recebe um alias de duas palavras em inglês (por exemplo, `Silver Heron`), gerado uma vez, persistido e único, sem relação com nome, Telegram ID ou carteira. Não é um código alfanumérico. O alias aparece sempre, com ou sem janela.
- **D5 — Cobrança de resposta é liga/desliga e gratuita de configurar.** O especialista escolhe `charges = true | false`. Quando cobra, vale o preço fixo da plataforma (`PRD-MVP-Pagamentos-Solana.md`, seção 4). O padrão é cobrar. Ativar a cobrança exige carteira (`/wallet`).
- **D6 — Janela de identidade paga, de valor, token e prazo fixos e automáticos.** O controle de divulgação só existe durante uma janela comprada por pagamento on-chain na devnet. **O especialista não configura valor nem token**: preço, token (o mint já configurado para pagamentos), destino (`fee_recipient`) e duração são parâmetros da plataforma, iguais para todos, e vão prontos dentro da transação que ele assina. Pagar com a janela ativa **soma** outro período ao fim do atual.
- **D6a — Pagamento atômico, montado pela plataforma.** O backend monta a transação (uma única transferência do token, com uma chave de referência única do pedido) e o especialista apenas a assina na própria carteira, pelo protocolo Solana Pay de pedido de transação. Se a transação for recusada, falhar na simulação ou não for incluída na cadeia, **não há movimentação do valor da janela e nenhuma janela é aberta**. O especialista não digita valor, token, destino nem assinatura. Só a transação gerada pelo pedido é creditada; uma transferência manual feita por fora do fluxo não é considerada. Uma transação incluída na cadeia que falhe só custa a taxa de rede em SOL, paga pelo próprio especialista, e nunca o valor da janela.
- **D7 — Ao pagar, o especialista fica não anônimo na hora.** A divulgação global passa a `name_and_contact` se houver contato cadastrado, senão a `name`. A partir daí ele altera livremente, inclusive voltando a `hidden`, quantas vezes quiser até o fim da janela. A tela anterior ao pagamento diz exatamente o que ficará visível; o pagamento é o consentimento.
- **D8 — Ao fim da janela, volta a anônimo e as escolhas são apagadas.** A divulgação global volta a `hidden` e todas as sobrescritas por chamada são removidas. Renovar a janela não restaura escolhas anteriores: cada período começa pela regra de D7.
- **D9 — Sobrescrita por chamada, só com janela ativa.** A sobrescrita é feita com o mesmo mecanismo que já identifica a chamada: o comando enviado como **Reply** a qualquer mensagem do bot daquela chamada. Sem Reply, o comando altera a configuração global. A sobrescrita termina com a chamada ou com a janela, o que ocorrer primeiro.
- **D10 — Quando cada preferência é avaliada.** A **identidade** é avaliada **a cada leitura**, inclusive o fim da janela; o que já foi entregue ao agente não é recolhido. A **cobrança** é fixada **na cotação de cada rodada** e não muda depois dela. A sobrescrita de cobrança afeta só as rodadas seguintes: como a rodada 1 é cotada antes de o especialista conhecer a chamada, ela sempre usa a configuração global.
- **D11 — Rodada gratuita não passa pelo caminho financeiro.** Sem cofre, sem taxa da plataforma, sem recibo on-chain, sem consumo de orçamento e sem retenção: a resposta nasce com `release_status = not_required` e fica disponível em `get_answer` quando chega, como no MVP Telegram. Não há prazo de resposta nem reenvio automático, porque ambos existem para proteger dinheiro.
- **D12 — Sem Solana configurada, ninguém é não anônimo.** O pagamento da janela é verificado na cadeia com a mesma configuração do PRD de Pagamentos. Com `PAYMENTS_ENABLED=false`, `/unlock` fica indisponível e toda identidade é `hidden`; as respostas são todas gratuitas e a preferência de cobrança continua gravada, sem efeito (`billing.reason = payments_disabled`). Janelas já pagas continuam valendo até expirar.
- **D13 — Toda falha fecha, nada abre.** Preferência ilegível, janela duvidosa, RPC indisponível ou transação não finalizada resultam em `hidden` e em janela **não** concedida. Nunca existe fallback que revele identidade ou credite uma janela sem verificação.
- **D14 — Roteamento por tópico exige homogeneidade de cobrança.** Sem `expertId`, se os especialistas disponíveis da especialidade tiverem modos de cobrança diferentes, a chamada falha com `EXPERT_SELECTION_REQUIRED`. A plataforma não escolhe sozinha entre gastar e não gastar.
- **D15 — Consentimento auditável sem duplicar dado pessoal.** Os eventos registram escopo e valores, mas não o conteúdo do contato (somente `set` e `cleared`).

### Pontos dos PRDs anteriores que mudam

| Tema | Antes | Neste PRD |
|---|---|---|
| Objeto `expert` em todas as saídas | `{ id, name, specialty }` com `name` obrigatório | `{ id, alias, specialty, identity, name?, contact? }`; `name` e `contact` só existem com janela ativa e autorização |
| `get_consultation_context().experts` | `name`, `available`, `paymentReady` | Acrescenta `alias`, `identity` e `billing`; `paymentReady` é `null` para especialista gratuito |
| Cobrança | Global (`PAYMENTS_ENABLED`) | Global da plataforma **e** escolha do especialista; efetivo = ambos |
| `ask_expert` / `send_followup` em modo pago | Sempre exigem `sessionId` e `requestId` | Exigem somente quando a rodada efetiva é paga |
| Preço de resposta | Fixo por configuração | Inalterado; vale só para especialistas que cobram |
| Pagamentos on-chain | Somente o comprador paga, pelo cofre | Acrescenta pagamento do especialista ao `fee_recipient` por fora do cofre (janela de identidade), em transação montada pela plataforma, sem alterar o programa |
| Superfície HTTP | API restrita à interface local, exceto o webhook do Telegram | Acrescenta os endpoints de pedido de pagamento da janela, que a carteira do especialista precisa alcançar (seção 7) |

### Simplificações

| Tema | Ideal (`PROJETO.md`) | Este MVP |
|---|---|---|
| Preço de resposta | Definido por especialista, dentro de faixas | Apenas cobrar ou não, ao preço fixo da plataforma |
| Janela de identidade | Modelo comercial validado | Valor e prazo fixos de configuração, hipótese a validar |
| Identidade | Credenciais verificadas e atestadas | Nome cadastrado pela plataforma, contato declarado sem verificação |
| Consentimento | Permissões por objeto, finalidade e prazo | Três níveis, global ou por chamada, só com janela ativa |
| Pagamento da janela | Sem custódia, integrado ao programa | Transferência comum de token de teste ao `fee_recipient`, em transação montada pela plataforma, assinada pelo especialista e conferida pelo backend |
| Anonimato | Chaves e identidades sob controle do especialista | Alias estável; carteira pública na cadeia |

## 3. Escopo funcional

**Dentro do escopo:**
1. O especialista cadastra contato e define se cobra, sem custo, por comando no Telegram, e consulta o estado em `/settings`.
2. O especialista compra uma janela de identidade com `/unlock`: recebe um pedido de pagamento com a transação pronta (valor, token e destino definidos pela plataforma), assina na carteira e o backend verifica a transação finalizada e abre (ou estende) a janela.
3. Dentro da janela, o especialista define a divulgação global e a sobrescreve para uma chamada respondendo à mensagem dela. Fora da janela, `/identity` é recusado.
4. Ao fim da janela, o backend volta a divulgação a `hidden`, apaga as sobrescritas e avisa o especialista.
5. O MCP e a API exibem alias e especialidade por padrão e acrescentam nome e contato somente conforme a identidade efetiva.
6. A cotação decide, por especialista e por rodada, se há pagamento. Rodada gratuita segue o fluxo do MVP Telegram, sem escrow. Uma chamada pode misturar rodadas pagas e gratuitas.

**Fora do escopo:** valor de resposta definido pelo especialista, preço, token ou duração da janela escolhidos pelo especialista, pacotes de duração, pagamento da janela por transferência manual ou por outro token, QR code do pedido (o pedido é enviado como link copiável), verificação do nome ou do contato, alias por comprador, revogação que recolha dados já entregues, interface web de preferências, autenticação de usuários na API, mudança no programa on-chain, múltiplos especialistas por rodada.

## 4. Arquitetura

```text
Especialista ──► Telegram ──► Webhook ──► Preferências + janela ──► Banco
     │  /unlock → link do pedido                 ▲
     ▼                                           │ confirma a transação finalizada por referência (RPC)
Carteira ── pede a transação ──► API (pedido de pagamento) ── monta a transação (valor, token, destino fixos)
     │ assina e envia
     └──────────► fee_recipient (devnet)

Agente → MCP → API → Serviço ── resolve preferência efetiva ──┬─► redação de identidade (toda saída)
                                                               └─► modo de cobrança da rodada (cotação)
                                                                     ├─ paga  → fluxo existente (cofre, retenção, settle)
                                                                     └─ gratuita → envio direto, release_status = not_required
```

O backend continua sendo a fonte de verdade do estado; **a cadeia é a fonte de verdade do pagamento da janela**. O backend nunca concede uma janela com base no que o especialista afirma: ele lê a transação. A redação acontece **uma única vez, na camada de serviço**, antes de qualquer serialização, para que nenhuma saída (MCP estruturado, espelho em texto, HTTP, erro, log) tenha caminho próprio para o dado protegido.

**Resolução da preferência efetiva** (função pura, com testes de tabela e relógio injetável; o relógio da produção é o do banco):

```text
janela ativa       = existe expert.identity_window_expires_at e agora < expert.identity_window_expires_at
identidade efetiva = hidden                                                  se não há janela ativa
                     chamada.identity_override ?? especialista.identity_disclosure   se há janela ativa
                     rebaixada para `name` se `name_and_contact` e não houver contato cadastrado
cobrança efetiva   = PAYMENTS_ENABLED
                     E (chamada.charges_override ?? especialista.charges)            (padrão: true)
                     E (carteira cadastrada, caso contrário EXPERT_WALLET_MISSING)
```

**Compra da janela de identidade** (valor, token e destino vêm da plataforma; o especialista só assina):

```text
/unlock
  → exige carteira cadastrada (/wallet); cria (ou reaproveita) um pedido de pagamento pendente com
    id aleatório, carteira pagadora = a cadastrada, referência única, valor, mint e destino
    (`fee_recipient` da conta Config) copiados da configuração naquele instante, e validade
  → envia ao especialista, em inglês: o que ficará visível (nome e contato, se houver), valor, token,
    duração, a taxa de rede em SOL que ele paga, a ressalva sobre alias e carteira pública, e o link
    Solana Pay do pedido
carteira do especialista
  → GET  /identity-windows/pay/:requestId           (rótulo e ícone do pedido)
  → POST /identity-windows/pay/:requestId { account }
        recusa se `account` ≠ carteira cadastrada, pedido expirado ou já creditado
        devolve a transação montada: uma única transferência do token (`transferChecked`) do pagador ao
        `fee_recipient`, com a referência como conta somente leitura; o pagador é o pagador da taxa
        novos pedidos incluem antes dela um limite fixo de 200.000 unidades de computação e preço de
        prioridade zero, para impedir que a Phantom acrescente instruções ao assinar; a taxa SOL normal
        continua aplicável; pedidos já emitidos preservam integralmente sua transação anterior
        repetições devolvem **a mesma** transação (mesmo blockhash) até a validade dela esgotar,
        para que assinar duas vezes não gere dois pagamentos
  → a carteira simula, mostra o valor e o especialista assina; se recusar, falhar ou não for incluída,
    nada se move
confirmação (worker, no intervalo de 5 s do pagamento, e também ao reenviar /unlock)
  → procura a transação pela referência; com commitment finalized, verifica sucesso, transferência única de
    exatamente o valor do pedido, mint, pagador igual ao do pedido e destino igual ao do pedido
  → trava o especialista, materializa uma expiração pendente, marca o pedido como creditado (assinatura única),
    abre a janela (agora + duração) ou soma uma duração ao fim atual, define a divulgação global conforme D7
    se a janela era nova e grava os eventos
  → confirma ao especialista o que está visível e até quando
sem transação finalizada → o pedido segue pendente; ele só expira depois que a validade do blockhash esgotou
                           e a ausência da transação foi confirmada; nada é creditado e nenhum valor se moveu
```

**Expiração:** a leitura sempre confere `agora < identity_window_expires_at`, então o anonimato volta mesmo com o worker parado. A materialização (divulgação global → `hidden`, sobrescritas removidas, evento `expired`, aviso ao especialista) é feita pelo worker existente ou, de forma preguiçosa, por qualquer comando de preferência ou pagamento daquele especialista, sempre sob o lock dele. É idempotente por janela. Um pagamento recebido depois do fim e antes da materialização materializa a expiração **primeiro** e só então abre a nova janela.

**Ciclo de uma consulta com preferências:**

```text
get_consultation_context()
  → experts[]: alias, specialty, identity, billing.mode, paymentReady, available
ask_expert(question, topic, expertId?, sessionId?, requestId?)
  → serviço trava o especialista, resolve a cobrança efetiva e a registra na cotação
  → paga:     fluxo atual (awaiting_deposit → depósito → funded → envio)
  → gratuita: chamada `open`, pergunta enviada ao especialista; resposta com `billing: "free"`
especialista responde (Reply)
  → paga: held → settle finalizado → released (inalterado)
  → gratuita: not_required, disponível em get_answer
get_answer(callId)
  → expert redigido conforme a identidade efetiva no instante da leitura
send_followup(callId, message)
  → cobrança efetiva resolvida de novo; pode abrir rodada paga ou gratuita
/identity ou /charge do especialista (global ou Reply)
  → grava a preferência, evento de auditoria e confirma o que passa a valer
```

**Comandos do especialista (Telegram, mensagens em inglês):**

| Comando | Requer janela? | Sem Reply (global) | Como Reply a uma mensagem da chamada |
|---|---|---|---|
| `/settings` | Não | Identidade efetiva, janela (fim), contato (mascarado), cobrança e carteira | Efetivo da chamada e origem de cada valor (global, chamada ou "locked") |
| `/unlock` | Não | Mostra termos, estado da janela e o link do pedido de pagamento para comprar ou estender | Rejeitado: compra é só global |
| `/identity hidden \| name \| name_and_contact` | **Sim** | Define a divulgação global | Sobrescreve para a chamada |
| `/identity default` | **Sim** | Rejeitado com orientação | Remove a sobrescrita da chamada |
| `/charge on \| off` | Não | Define o padrão global | Sobrescreve para as próximas rodadas da chamada |
| `/charge default` | Não | Rejeitado com orientação | Remove a sobrescrita da chamada |
| `/contact <e-mail \| https URL \| @usuário>` e `/contact clear` | Não | Cadastra ou remove o contato | Rejeitado: contato é só global |

Todos exigem conversa privada com o bot e Telegram ID de um especialista cadastrado, como o `/wallet`. Cada confirmação diz exatamente o que o agente passa a ver e, na janela, até quando; por exemplo: `Identity for this call: name only. Your contact stays hidden. Your window ends at 2026-10-05 17:00 UTC.` Comando de identidade sem janela recebe: `Identity controls are locked. Unlock them with /unlock.` A orientação para texto solto passa a mencionar `/settings`.

### Parâmetros iniciais (configuráveis, a validar)

| Parâmetro | Valor inicial | Observação |
|---|---|---|
| Divulgação padrão | `hidden` | Aplicada a todo especialista, inclusive os já existentes. |
| Cobrança de resposta padrão | ligada | Preserva o comportamento atual; exige carteira. |
| `IDENTITY_WINDOW_PRICE` | 1,00 (1 000 000 unidades) | Token de teste do mint configurado para pagamentos (o especialista não escolhe valor nem token); hipótese comercial. Validado no startup quando pagamentos estão habilitados; deve ser maior que zero. |
| `IDENTITY_WINDOW_SECONDS` | 86 400 (24 h) | Duração de cada período; pagar de novo soma outro período ao fim da janela ativa. |
| `IDENTITY_WINDOW_REQUEST_TTL_SECONDS` | 600 (10 min) | Validade do pedido de pagamento para obter a transação; a transação em si vale pelo blockhash. |
| Commitment da compra | `finalized` | Não se concede janela com base em transação reversível. |
| Pedidos pendentes por especialista | 1 | `/unlock` repetido reaproveita o pedido pendente. |
| Alias | duas palavras em inglês, únicas sem diferenciar maiúsculas | Gerado uma vez pelo banco; sem relação com nome, Telegram ID ou carteira. |
| Contato | 3 a 200 caracteres, uma linha, formato restrito | Texto livre é rejeitado (ver seção 10). |
| Escopo da sobrescrita | uma chamada, até ela encerrar ou a janela acabar | Chamada `closed` rejeita novas sobrescritas com aviso. |
| Rodada gratuita | sem prazo e sem reenvio | Igual ao MVP Telegram. |

## 5. Modelo de dados mínimo

**`experts`** (acréscimo): `alias` (obrigatório, único sem diferenciar maiúsculas, gerado por função do banco), `contact` (nullable), `contact_updated_at`, `identity_disclosure` (enum `hidden` | `name` | `name_and_contact`, padrão `hidden`), `identity_window_expires_at` (nullable; fim da janela corrente), `identity_window_id` (nullable; janela que ainda não foi materializada como expirada), `charges` (boolean, padrão `true`), `preferences_updated_at`.
A mesma função de banco gera o alias no backfill da migração e em experts criados depois (seed), para existir uma única implementação e nenhuma colisão silenciosa: esgotado o espaço de combinações, a geração falha de forma explícita.

**`calls`** (acréscimo): `identity_override` (nullable, mesmo enum) e `charges_override` (nullable). `NULL` significa "usar a configuração global".

**`expert_identity_windows`**: `id`, `expert_id`, `starts_at`, `expires_at` (fim atual, estendido a cada pagamento), `expired_at` (materialização; nullable), `created_at`. No máximo uma janela não materializada por especialista (índice parcial único).

**`expert_identity_payment_requests`**: `id` (aleatório, usado na URL), `expert_id`, `payer_wallet` (a carteira cadastrada no momento do pedido), `reference` (chave pública única), `mint`, `amount`, `destination_owner` (`fee_recipient`), `period_seconds` (cópias da configuração no pedido, imunes a mudanças posteriores), `status` (`pending` | `credited` | `expired`), `request_expires_at`, `tx_blockhash`, `tx_last_valid_block_height` e `tx_message` (a transação montada, para devolver sempre a mesma), `signature` (**único** quando creditado), `window_id`, `created_at`, `credited_at`. Índice parcial único: no máximo um pedido `pending` por especialista. Um pedido nunca é creditado sem transação finalizada que o confirme.

**Modo de cobrança de cada rodada:** rodada paga é a que possui linha em `call_escrows` para a pergunta; rodada gratuita é a que não possui. Não há coluna duplicada. O `round` das rodadas pagas continua único por chamada e crescente; rodadas gratuitas entre elas não consomem número.

**`expert_preference_events`** (append-only): `id`, `expert_id`, `call_id` (nullable), `setting` (`identity` | `charges` | `contact` | `identity_window`), `old_value`, `new_value`, `origin` (`expert` | `system`), `telegram_update_id` (nullable, único quando presente), `window_id` e `payment_request_id` (nullable; garantem por índice único que cada janela expira uma vez e cada pedido é creditado uma vez), `created_at`. Para `contact`, os valores são apenas `set` e `cleared`; para `identity_window`, `started`, `extended`, `expired` ou `rejected:<código>`. Atualizações e exclusões são recusadas por trigger.

Alterações de preferência e pagamento travam a linha do especialista (e a da chamada, quando houver) na mesma ordem de lock usada pela criação de chamada e pelo follow-up, o que serializa a mudança contra a cotação e a expiração e evita deadlock. A leitura da cadeia acontece **fora** da transação, e os efeitos dentro dela.

**Migração:** nova migração 011 com `.up.sql` e `.down.sql`. Se o tipo enum e seu uso não puderem conviver na mesma transação, seguem em migrações separadas, como já ocorreu nas migrações 004–006.

## 6. Programa on-chain

**Sem alteração.** O programa de escrow, o IDL, o cliente gerado e as invariantes do `PRD-MVP-Pagamentos-Solana.md` permanecem. Rodada gratuita não cria nenhuma conta on-chain. O pagamento da janela de identidade é uma **transferência comum de token** do especialista ao `fee_recipient` (lido da conta `Config` já existente), em **uma única transação** montada pelo backend, fora do cofre e fora de qualquer instrução do programa. A atomicidade é a da própria rede: a transação tem uma só instrução de transferência, então ou ela é executada por inteiro ou nada do valor se move.

Consequências declaradas:
- A carteira do especialista é pública e persistente nas rodadas pagas e no pagamento da janela. `identity: hidden` oculta nome e contato **na plataforma**, não torna a carteira anônima na cadeia (seção 9).
- Como a plataforma não custodia saldo do especialista, o valor da janela **não** é descontado de ganhos futuros: é um pagamento explícito, assinado por ele.
- O backend **nunca assina** o pagamento nem movimenta fundos do especialista: ele só monta a transação e confere o resultado. A `authority` não participa.
- Como o valor, o token e o destino vêm prontos, não existe "transferência rejeitada com dinheiro perdido" no fluxo normal. O especialista paga apenas a taxa de rede em SOL, e somente se a transação for incluída na cadeia.

## 7. Contratos de API e MCP

Objeto `expert` em **todas** as saídas (`ask_expert`, `send_followup`, `get_answer`, `stop_responses`, `get_consultation_context`, `GET /calls/:id`, `POST /calls`):

```text
{ id, alias, specialty, identity: "hidden" | "name" | "name_and_contact", name?, contact? }
```

`name` só existe se `identity` ≠ `hidden`; `contact` só existe se `identity` = `name_and_contact` e houver contato cadastrado. Campos ausentes são omitidos, não enviados como `null`. A mudança é incompatível com clientes que liam `expert.name` como obrigatório e é registrada no README. O contrato **não expõe** o fim da janela nem o fato de o especialista ter pagado.

```text
GET  /consultation-context   → experts[] com alias, identity, billing: { mode: "paid" | "free", reason?: "expert_choice" | "payments_disabled" }, paymentReady (boolean | null)
POST /calls                  { question, topic, expertId?, buyerWallet?, sessionId?, requestId? } → cotação se a cobrança efetiva for paga; senão chamada `open` com `billing: "free"` e sem `payment`
POST /calls/:id/messages     → rodada paga com nova cotação, ou follow-up gratuito, conforme a cobrança efetiva no momento
POST /telegram/webhook       → inclui /settings, /unlock, /identity, /charge e /contact
GET  /identity-windows/pay/:requestId    → rótulo e ícone do pedido de pagamento (Solana Pay)
POST /identity-windows/pay/:requestId    { account } → transação montada (base64) e mensagem, ou erro explícito
```

Os dois últimos endpoints são os únicos novos que a carteira do especialista precisa alcançar, então exigem a mesma exposição restrita do webhook (somente essas rotas e o webhook; todo o resto da API continua na interface local). Eles **não** aparecem no MCP, não aceitam nem devolvem nome, contato ou identidade, e só respondem para um `requestId` aleatório, pendente e ligado à carteira cadastrada. Nenhum endpoint HTTP concede a janela: ela só nasce da confirmação da transação na cadeia.

- `pricing` do contexto continua global e vale **apenas** para especialistas com `billing.mode = "paid"`.
- `sessionId`, `requestId` e `buyerWallet` são obrigatórios somente para rodada paga. Em rodada gratuita são aceitos e **não geram reserva**; a resposta traz `billing: "free"` para o agente saber que nada foi gasto.
- `stop_responses` decide pela pergunta **pendente**: paga usa o caminho financeiro atual; gratuita encerra a chamada e avisa o especialista. Rodadas anteriores já liquidadas não influenciam.
- `get_answer` inclui `billing` em cada mensagem. A retenção continua aplicada somente a mensagens `held`.
- Erros novos: `EXPERT_SELECTION_REQUIRED` (409). Os existentes continuam e **nenhuma mensagem de erro inclui nome, contato ou Telegram ID**.
- As instruções do MCP passam a orientar o agente a: tratar o alias como identidade completa quando `identity` for `hidden`; não tentar descobrir quem é o especialista; **não assumir que um nome mostrado antes continuará visível**, pois a identidade pode voltar a `hidden` a qualquer leitura; apresentar nome e contato ao usuário somente quando vierem na resposta; não prometer privacidade da carteira.

**Mensagens ao especialista (inglês).** Pergunta de rodada gratuita, mantendo a instrução de Reply: `This question is unpaid, according to your settings. Reply to answer.` A pergunta paga continua com valor e prazo. Avisos específicos: termos da compra em `/unlock`, com o link do pedido; carteira ausente (`Add your wallet with /wallet before unlocking identity controls.`); janela aberta ou estendida, com fim em UTC; pedido ainda pendente; pedido expirado sem pagamento (`No payment was made.`); janela encerrada com identidade de volta a `hidden`; identidade bloqueada sem janela; ativar cobrança sem carteira (`Add your wallet with /wallet before turning charging on.`); cobrança ativada com pagamentos desabilitados; contato inválido; comando em grupo; Reply a chamada encerrada; `default` sem Reply. Todos são idempotentes por `update_id`.

## 8. Milestones

Cada milestone entrega algo demonstrável e reduz o risco do seguinte. Nenhum item é marcado antes da implementação, da verificação e da confirmação do usuário.

### Milestone 1 — Domínio de preferências, alias e janela de identidade (off-chain, sem Telegram e sem Solana)
Toda a lógica é testada com relógio injetável e um verificador de pagamento falso **somente nos testes**, nunca selecionável por configuração de produção.
- [x] Migração 011 (e `down`): colunas em `experts` e `calls`, enum de divulgação, função geradora de alias, backfill dos especialistas existentes, `expert_identity_windows`, `expert_identity_payment_requests` e `expert_preference_events`
- [x] Todos os especialistas existentes migram com `identity_disclosure = hidden`, `charges = true`, sem janela e com alias único; teste de unicidade e de colisão simulada
- [x] Função pura de resolução da identidade e da cobrança efetivas, com testes de tabela (sem janela, janela ativa, janela vencida, sobrescrita, contato ausente, pagamentos desabilitados, carteira ausente)
- [x] Abertura e extensão da janela com divulgação inicial conforme D7; materialização da expiração (divulgação global a `hidden`, sobrescritas removidas) idempotente por janela e sob lock
- [x] Pagamento recebido depois do fim e antes da materialização materializa a expiração primeiro; teste de corrida entre expiração e pagamento
- [x] Validação do contato (e-mail, URL `https`, `@usuário`), com testes de rejeição de texto livre, múltiplas linhas, caracteres de controle e tamanho
- [x] Serviço de preferências com locks na ordem existente, idempotência por `update_id` e evento de auditoria

### Milestone 2 — Redação de identidade em todas as saídas

**Recorte de lançamento gratuito PRD-22 M22.3 (20/11/2026).** O desenho anterior vinculou nome e contato à janela de identidade. Na consulta gratuita do novo portal, o especialista pode autorizar seu nome, localização e organização profissional com padrão fechado. A projeção do catálogo lê as permissões atuais. A da conversa exige autorização desde sua criação e aplica revogação em cada leitura. O e-mail de cadastro é privado. O contato de divulgação segue a janela de identidade. Essa mudança segue D-E22-14 e D-E22-18 e tem verificação e aceite próprios. Evidência no [WORKLOG](../../WORKLOG.md#2026-11-20--prd-22-m223-local-specialist-privacy-delivery).
- [x] Objeto `expert` redigido na camada de serviço e usado por todas as rotas HTTP e tools do MCP
- [x] `get_consultation_context` com `alias`, `identity`, `billing` e `paymentReady` anulável
- [x] Testes de vazamento sobre `structuredContent`, espelho em texto, corpo HTTP, mensagens de erro e logs, com especialista sem janela, com `name` e com `name_and_contact`
- [x] Fim da janela aplicado nas leituras seguintes sem depender do worker; teste com relógio avançado e worker parado
- [x] Esquemas do MCP, instruções do agente e README atualizados para o contrato incompatível (`name` opcional) e para a identidade volátil
- [x] Regressão do MVP Telegram e do MVP de Pagamentos com especialistas anônimos (padrão)

### Milestone 3 — Compra e verificação da janela de identidade (devnet)
- [x] `IDENTITY_WINDOW_PRICE`, `IDENTITY_WINDOW_SECONDS` e `IDENTITY_WINDOW_REQUEST_TTL_SECONDS` validados no startup junto com `PAYMENTS_ENABLED`; valor e token nunca vêm do especialista; `/unlock` indisponível com pagamentos desabilitados
- [x] Pedido de pagamento: cópia da configuração no momento do pedido, um pedido pendente por especialista, `/unlock` repetido reaproveita o pedido
- [x] Endpoints `GET`/`POST /identity-windows/pay/:requestId`: recusam conta diferente da carteira cadastrada, pedido expirado ou já creditado; devolvem sempre a mesma transação até o blockhash expirar; só os endpoints do pedido e o webhook ficam na exposição restrita
- [x] Transação montada com uma única transferência do token ao `fee_recipient` e a referência do pedido; teste de que alterar valor, token, destino ou instruções a torna não creditável
- [x] Confirmação por referência com `finalized`: sucesso, valor exato, mint, pagador e destino do pedido; assinatura única; assinar o mesmo pedido duas vezes nunca credita duas vezes
- [x] Testes de nenhuma movimentação: recusa da carteira, falha na simulação, transação não incluída, blockhash expirado e RPC indisponível deixam o pedido pendente ou expirado, sem janela e sem alteração de saldo
- [x] Pedido só expira depois de esgotada a validade do blockhash e confirmada a ausência da transação; teste de transação que pousa perto do fim do prazo
- [x] Expiração da janela materializada pelo worker existente, com aviso ao especialista, idempotente por janela
- [x] Teste em validador local ou devnet com uma compra real de ponta a ponta, uma recusada e uma abandonada, e registro das assinaturas e dos saldos no `WORKLOG.md`
- [x] Logs sem segredos e métricas: pedido criado, transação entregue, compra confirmada, pedido expirado, janela aberta, estendida, expirada

### Milestone 4 — Comandos do especialista no Telegram
- [x] `/settings`, `/unlock`, `/identity`, `/charge` e `/contact` globais, em conversa privada e por Telegram ID, no mesmo padrão do `/wallet`
- [x] `/identity` recusado sem janela ativa, com a orientação de `/unlock`; livre e ilimitado dentro dela
- [x] Sobrescrita por chamada por Reply a qualquer mensagem do bot da chamada (pergunta, lembrete, follow-up); Reply a chamada de outro especialista é recusado sem revelar a chamada
- [x] `/identity default` e `/charge default` apenas como Reply; confirmações em inglês que dizem o que o agente passa a ver e até quando
- [x] `/unlock` informa antes do pagamento o que ficará visível, o valor, o token, a duração, a taxa de rede em SOL e o link do pedido, sem pedir ao especialista que digite valor, token, destino ou assinatura
- [x] `/charge on` exige carteira; aviso quando pagamentos estão desabilitados na plataforma
- [x] Chamada `closed` rejeita sobrescritas com aviso; todas as respostas idempotentes por `update_id`
- [x] Orientação de texto solto atualizada; logs registram somente o resultado, sem nome nem contato

### Milestone 5 — Cobrança por especialista
- [x] Cobrança efetiva resolvida na criação da chamada e em cada follow-up, sob o lock do especialista; modo fixado na cotação
- [x] Chamada gratuita em plataforma com pagamentos habilitados: status `open`, sem `call_escrows`, sem taxa, sem consumo de orçamento, resposta `not_required`
- [x] `sessionId`, `requestId` e `buyerWallet` exigidos somente em rodada paga; rodada gratuita responde `billing: "free"`
- [x] `EXPERT_SELECTION_REQUIRED` quando o tópico casar com especialistas de cobrança diferente e não houver `expertId`
- [x] `stop_responses` e `get_answer` corretos em chamada mista (paga, gratuita, paga), com `billing` por mensagem
- [x] Teste de corrida: `/charge off` concorrente com cotação; rodada já cotada permanece paga e a seguinte é gratuita
- [x] Mensagens ao especialista: pergunta gratuita sem valor e prazo; pergunta paga inalterada
- [x] Regressão com `PAYMENTS_ENABLED=false` (tudo gratuito, todos anônimos, preferência de cobrança guardada sem efeito)

### Milestone 6 — Validação ponta a ponta e documentação

Implementação da validação reproduzível: `npm run test:privacy-e2e` (Codex CLI real → MCP stdio → API → PostgreSQL → validador local, com Telegram sintético e relógio de identidade injetado). O roteiro de aceitação com Telegram, Phantom e devnet reais e a revisão das ameaças estão na seção "End-to-end privacy validation" do README. O teste local não substitui a demonstração real exigida abaixo; as evidências e limitações ficam no `WORKLOG.md`. Nova compra após expiração aplica D7 por novo consentimento de pagamento e não restaura sobrescritas anteriores.

- [x] Ciclo completo via Codex CLI (stdio): especialista anônimo e gratuito; depois compra da janela na devnet, nome autorizado, cobrança ligada e alteração livre durante a janela
- [x] Fim da janela: o agente volta a ver apenas o alias, as escolhas foram apagadas e uma nova compra exige nova escolha
- [x] Chamada mista com dois cofres e uma rodada gratuita no meio, sem mistura de recibos ou orçamentos
- [x] Modelo de ameaças e riscos residuais (seções 9 e 10) revisados; varreduras de segredos e dependências executadas ou ausência registrada no `WORKLOG.md`
- [x] README e `WORKLOG.md` atualizados; evidências registradas
- [x] Regressão final do MVP Telegram com pagamentos desabilitados

## 9. Riscos técnicos a validar cedo

- **Transferência manual fora do fluxo não é creditada:** o fluxo normal impede erro de valor ou de token, porque a transação vem pronta. Se o especialista, mesmo assim, enviar tokens ao `fee_recipient` por conta própria, nada é creditado e a plataforma não possui caminho automático de devolução (a `authority` só opera o cofre). O bot nunca pede transferência manual, e o texto de `/unlock` diz que só o link do pedido vale.
- **Alcançabilidade dos endpoints do pedido:** a carteira do especialista precisa acessar os endpoints de pedido, o que exige uma exposição pública restrita, além do webhook. Sem ela, a compra não funciona (e a janela não é concedida). Em demo, usa-se a mesma exposição restrita do lançador de testes reais.
- **Carteira e SOL do especialista:** o especialista precisa de uma carteira compatível com Solana Pay (pedido de transação), com o token de teste e SOL para a taxa de rede. Sem isso, a compra não ocorre e nada se move. O link do pedido é texto copiável; QR code é melhoria futura.
- **Taxa de rede de transação incluída e falha:** a rede pode cobrar a taxa em SOL de uma transação que foi incluída e falhou. O valor da janela não se move, mas essa taxa não é devolvida. O aviso de `/unlock` menciona a taxa.
- **Correlação por alias estável:** o alias e o `expertId` são fixos. Se um especialista ficar não anônimo, o comprador que leu o nome passa a reconhecê-lo em todas as outras chamadas, mesmo depois que a janela terminar e ele voltar a ser anônimo. O aviso da compra deve dizer isso. Mitigação futura em aberto: alias por comprador (descartado neste MVP porque o diretório compartilhado pediria alias diferentes por carteira).
- **Carteira pública:** nome oculto não significa anonimato na cadeia. O pagamento da janela associa, publicamente, a carteira cadastrada ao `fee_recipient`; se essa carteira for conhecida em outro contexto, as rodadas e a compra são associáveis ao especialista. A documentação e o MCP não podem prometer o contrário.
- **Identidade volátil para o agente:** o nome pode desaparecer das leituras seguintes quando a janela termina ou o especialista oculta. Agentes devem tratar o que já receberam como dado próprio e não depender de reaparecer.
- **Incentivo da plataforma:** cobrar pela visibilidade cria um conflito possível (a plataforma ganha quando mais especialistas ficam públicos). Valor e prazo são fixos e públicos, e o anonimato continua sendo o padrão sem custo.
- **Rodada 1 sem sobrescrita por chamada:** a primeira rodada é cotada antes de o especialista conhecer a chamada; a configuração da chamada só vale a partir das rodadas seguintes. É limitação do desenho, não um erro.
- **Dado já entregue não é recolhido:** revogar a divulgação, deixar a janela expirar ou ligar a cobrança não apaga o que o agente leu antes. O texto dos avisos deve dizer isso.
- **Dependência de RPC e finalidade:** sem RPC ou sem transação finalizada, nenhuma janela é concedida (D13). É risco residual aceito na devnet.
- **Slot ocupado por chamada gratuita:** sem prazo e sem reenvio, uma chamada gratuita mantém o especialista reservado até resposta ou `stop_responses`, como já ocorre no MVP Telegram. A API continua sem autenticação, e esse risco é aceito na interface local.
- **Resposta gratuita sem garantia financeira:** não há pagamento condicionando a entrega; a única proteção é o roteamento por Reply. É escolha do especialista, declarada no PRD.
- **Mudança incompatível de contrato:** clientes que dependiam de `expert.name` quebram. Mitigado por esquema versionado e atualização das instruções do MCP no mesmo milestone.
- **Atrito do roteamento por tópico:** `EXPERT_SELECTION_REQUIRED` obriga o agente a escolher `expertId` quando os modos divergem. Aceito em troca de nunca gastar sem escolha explícita.

## 10. Modelo de ameaças resumido

**Ativos:** nome e contato do especialista, Telegram ID, alias, preferências, janela de identidade, trilha de consentimento, fundos dos cofres, receita da janela.
**Atores:** agente/comprador, especialista, plataforma, atacante externo, operador do RPC.
**Fronteiras de confiança:** Telegram → webhook; agente → MCP → API local; navegador/carteira → checkout e endpoints públicos restritos de pagamento; API → banco; API/navegador → RPC; API → logs. Revisão M6 em 2026-10-05: o checkout autorizado posteriormente é parte da superfície existente; M6 acrescenta testes e documentação, sem novo endpoint ou capacidade de assinatura.

| Ameaça | Mitigação |
|---|---|
| Agente ou usuário tenta descobrir a identidade oculta | Redação única na camada de serviço; testes sobre todas as saídas, inclusive erros e logs; Telegram ID nunca exposto; fim da janela e janela ativa não são expostos ao agente |
| Conteúdo do contato usado como injeção de instruções no agente | Formato restrito (e-mail, URL `https`, `@usuário`), limite de tamanho, linha única; exposto como campo de dado rotulado, nunca concatenado a instruções |
| Alias que revela o especialista | Gerado pelo banco, sem derivação de nome, Telegram ID ou carteira; lista de palavras que não contém nomes próprios |
| Terceiro altera preferências ou compra janela em nome de um especialista | Comandos só em conversa privada, por Telegram ID, com segredo do webhook; a transferência precisa sair da carteira cadastrada; Reply só aceito se a mensagem pertencer ao especialista autenticado |
| Janela creditada sem pagamento (assinatura forjada, repetida ou reaproveitada) | Só se credita pela confirmação, por referência única do pedido, de uma transação finalizada com valor, mint, pagador e destino do pedido; assinatura `UNIQUE`; nenhum endpoint HTTP concede a janela; sem fallback |
| Pedido usado por outra pessoa ou para outra carteira | `requestId` aleatório e pendente; o `POST` só monta a transação para a carteira cadastrada no pedido; valor, token e destino vêm do pedido, nunca da requisição |
| Endpoint público usado para enumerar especialistas ou pedidos | Identificador aleatório, resposta uniforme para pedido desconhecido, expirado ou creditado; nenhum dado de identidade nas respostas; limite de taxa |
| Pagar duas vezes o mesmo pedido | A transação devolvida é sempre a mesma (mesmo blockhash) até expirar; assinaturas idênticas não duplicam; o pedido só é creditado uma vez |
| Pagamento concorrente do mesmo especialista | Lock da linha do especialista; leitura da cadeia fora da transação e efeitos dentro dela; um pedido pendente por especialista |
| Janela continua depois do fim por falha do worker | Checagem de `agora < expires_at` em cada leitura, com o relógio do banco; materialização preguiçosa sob lock |
| Escolha antiga reaparece ao renovar | Expiração apaga divulgação global e sobrescritas; nova janela segue D7 |
| Mudança de cobrança entre cotação e envio | Lock da linha do especialista; modo fixado na cotação e imutável |
| Rodada paga entregue como gratuita (ou o inverso) por divergência de estado | Modo derivado da existência de `call_escrows` para a pergunta; teste de chamada mista; falha fecha |
| Disputa sobre quem autorizou a divulgação | `expert_preference_events` append-only, com `update_id` único e eventos `system` para expiração |
| Phishing pedindo pagamento de janela a outro endereço | O destino vem sempre da conta `Config` on-chain, dentro da transação que a carteira exibe; o bot é o único canal de `/unlock`; só o link do pedido é creditado |
| Vazamento por logs | Logs registram resultado da operação, nunca nome, contato ou conteúdo de comando |
| Injeção no checkout, clickjacking ou carteira modifica a transação | HTML estático e `textContent`; CSP, anti-framing e no-referrer; consentimento explícito, Devnet, termos, assinatura e mensagem verificados antes do envio; blockhash conferido antes e depois da assinatura |
| Nova cobrança após envio incerto pelo navegador | Assinatura pública registrada em `sessionStorage` antes do envio; pagamento bloqueado na mesma aba inclusive após reload; a janela só abre pela confirmação finalizada do backend; sem novo envio automático |
| Link de pedido revela dados de pagamento ou permite abuso público | ID aleatório, escopo do túnel e limite por IP/processo; status expõe apenas carteira e termos públicos, inclusive em recibos creditados/expirados; links devem ser compartilhados somente pelo bot. O limite não é distribuído e não autentica usuários |
| Preferência corrompida ou ilegível | Resolve para `hidden`; cobrança segue o caminho fechado atual |

**Suposições:** o Telegram ID autentica o especialista; o nome cadastrado pela plataforma é verdadeiro; o RPC responde com honestidade; a devnet pode ser reiniciada sem aviso. **Riscos residuais** ficam registrados no `WORKLOG.md`, com responsável e data de revisão.

## 11. Critério de sucesso

Demonstrar, com o MCP em stdio, o Telegram e a devnet reais, sem alterar nada diretamente no banco:

Especialista recém-cadastrado aparece ao agente apenas com alias e especialidade e **não consegue** mudar a identidade → pede `/unlock`, assina na carteira a transação pronta (valor e token da plataforma) na devnet e fica não anônimo na hora → o agente vê o nome (e o contato, se houver) → o especialista altera livremente, inclusive ocultando de novo e autorizando só uma chamada → desliga a cobrança e a rodada seguinte é gratuita, sem cofre e com resposta disponível ao chegar → a janela termina e o agente volta a ver somente o alias, com as escolhas apagadas → nova compra exige nova escolha.

Critérios mensuráveis:
- nenhum nome, contato ou Telegram ID em qualquer saída, erro ou log de um especialista sem janela ativa, em toda a suíte;
- nenhuma janela creditada sem transação finalizada com valor, mint, pagador e destino do pedido, e nenhuma assinatura ou pedido creditado duas vezes;
- nenhuma movimentação do valor da janela quando o especialista recusa, a transação falha ou não é incluída, comprovada pelos saldos antes e depois;
- após o fim da janela, nenhuma leitura devolve nome ou contato, mesmo com o worker parado;
- toda mudança de preferência, compra e expiração com evento de auditoria único e idempotente;
- nenhuma rodada gratuita com linha em `call_escrows`, taxa, reserva de orçamento ou retenção;
- nenhuma rodada paga com resposta liberada antes do `settle` finalizado, inclusive em chamadas mistas;
- regressão verde dos MVPs Telegram e de Pagamentos.

## 12. Próximos passos fora desta fase

Preço e duração da janela validados com dados reais e eventuais pacotes; QR code do pedido de pagamento; preço de resposta definido pelo especialista dentro de faixas publicadas; credenciais verificadas e atestado do contato; alias por comprador; permissões por Knowledge Object com finalidade e prazo (`PROJETO.md`); interface web de preferências; revogação com chave controlada pelo especialista, que exige arquitetura de criptografia própria.

Nenhum item acima ou da seção 8 deve ser marcado como concluído antes da implementação, da verificação e da confirmação do usuário.
