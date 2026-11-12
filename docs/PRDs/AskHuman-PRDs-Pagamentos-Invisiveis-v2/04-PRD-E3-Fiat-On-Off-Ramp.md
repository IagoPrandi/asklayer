# PRD E3 — Entrada e saída de moeda fiduciária com parceiro de pagamentos

> **Current checkout context (2026-11-02):** This documentation package was brought from the financial branch; its E0 implementation and evidence remain on that branch and are not integrated in this checkout. Financial development remains paused. The Telegram Mini App was subsequently archived; references below are historical and do not reactivate its scope. Historical acceptance remains limited to its recorded scope.

**Produto:** AskHuman · **Data:** 2026-10-23

**Status da execução:** Não iniciado; milestones não iniciados. Configuração e homologação específica BlindPay recebidas de E0/M2 para execução nesta etapa; preflight histórico não constitui implementação de E3.

**Estado da especificação:** Proposta; aceite de implementação pendente.

**Dependência:** E0 e E1; E2 para experiência sem SOL. **Primeiro corredor alvo:** BRL/Pix ⇄ USDC/Solana, condicionado a homologação. **Parceiro candidato:** BlindPay ou equivalente.

**Fronteira com E0:** E0 entrega contratos neutros, matriz documental e riscos fiat; não exige configuração/aceite de termos nem fluxo BlindPay para concluir a fundação. E3 é responsável por configurar o candidato, validar ambiente/controle/corredor e demonstrar os fluxos antes de habilitá-los. Proposta de fornecedor e preflight prévio não equivalem a contratação ou homologação.

## 1. Objetivo

Permitir que compradores financiem suas wallets e especialistas transfiram ganhos para banco/Pix sem blockchain visível. A AskHuman **não recebe recursos bancários em conta própria** e não armazena uma conta-corrente de clientes. O provedor pode controlar componentes de liquidação, mas seu modelo de custódia precisa ser identificado no contrato; preferir carteira **externa** de titularidade do participante sobre wallet custodial do provedor.

## 2. Fluxos e contratos financeiros

**Pay-in:** titular autenticado → KYC aprovado pelo parceiro quando obrigatório → quote/condições e instruções de Pix → confirmação bancária → câmbio/conversão → token creditado na wallet do titular → evento reconciliado com Solana → disponível para aprovar consulta. Um Pix iniciado ou um webhook `processing` **não** é saldo disponível.

**Payout:** especialista com `Earned` liquidado e tokens realmente disponíveis → conta bancária verificada e elegível → quote (valor bruto, taxa, câmbio, líquido, validade) → confirmação do titular → autorização Solana **para o valor e quote exatos** → parceiro coleta tokens → transferência bancária → recibo. `payout.completed` do parceiro é a evidência de recebimento fiduciário; transferência on-chain sozinha não é.

**Reversão:** payout falhou após coleta de tokens → provider reembolsa wallet de origem/refund wallet sob identificação correta; conciliar retorno token com status e eventuais custos. Falha/reembolso de uma consulta **não é** estorno Pix automático.

### Notas técnicas do candidato BlindPay

A documentação descreve wallets externas Solana, `prepare-delegate-solana`, autorização específica de quote e webhooks assinados. O fluxo de payout externo usa delegação SPL **por quote**; não há aprovação ilimitada reutilizável, e quote pode expirar durante a assinatura. Endpoints e semântica final devem ser congelados em teste real de sandbox. Wallet **managed** do próprio provedor é outra modalidade e implica custódia por ele, não é o default deste PRD.

## 3. Dados, API e políticas

`fiat_customer_links` (referências KYC), `fiat_bank_accounts` (IDs opacos), `fiat_quotes`, `fiat_transfers`, `fiat_webhook_events`, `fiat_reconciliation`. Campos essenciais: owner, direção, rail, país, moeda de origem/destino, unidades mínimas, mint/chain, FX/spread/tarifas exatos, expiry, destinatário de reembolso, provider IDs, sig da cadeia, status final bancário, policy version.

- **RF01:** montar adapter isolado para clientes, contas, quotes, instruções Pix, payins, payouts, consultas de status e webhooks; sem SDK provedor no domínio de consulta.
- **RF02:** validar titularidade de bank account e wallet sob as regras aplicáveis; recusar destino de outra pessoa quando não permitido pelo parceiro e política.
- **RF03:** somente liberar pay-in como USDC disponível após constatação on-chain (network/mint/amount/destino/finalidade) e conciliação do status do parceiro.
- **RF04:** provider webhooks verificados por assinatura/timestamp/ID; payload em inbox durável, deduplicação e replay controlado; não registrar dados bancários completos em log.
- **RF05:** quote efêmera e imutável; ao expirar, novo quote exige nova revisão e autorização se valor/taxa/câmbio mudar.
- **RF06:** `Earned` não é `Withdrawable`: ganhos liquidados podem ter sido transferidos ou comprometidos em outra operação; saldo wallet e payouts pendentes são verificados separadamente.
- **RF07:** restrições de moeda/rail por país e tipo de cliente, limites mínimos/máximos e KYC `on_hold/rejected` impedem movimentação.
- **RF08:** saques automáticos são recurso posterior com política própria, não autorização implícita criada pelo cadastro bancário.

## 4. Milestones e submilestones

### M1 — Homologação de provedores e compliance por corredor

**D-E3-1 (D-E0-2), transferência decidida em 24/10/2026:** o usuário determinou “deixe a parte de configuração do blindpay para o prd relativo a implementação dele”. Previsto anteriormente: configuração/onboarding e prova inicial BlindPay em E0/M2. Realizado/replanejado: configuração fica em E3/M1.1, termos/consentimento em M1.3, cliente/wallet/pay-in em M2 e payout/reembolso/conciliação em M3/M4. Motivo: acoplar homologação ao adaptador fiat, preservando o domínio neutro de E0. Evidências históricas recebidas: [matriz e traces B01–B03](https://github.com/IagoPrandi/asklayer/blob/7b486324a2122579c44aecb39ecd3220cafbf960/docs/payments/provider-capabilities.md), com GET development 200 e sessões de termos iniciadas, sem tos_id verificado ou fluxo financeiro. Não há implementação/homologação nova nesta transferência. Impacto: E0 não depende deste onboarding; E3 conserva seus critérios de corredor, sandbox e aceite antes de habilitação. Referência: WORKLOG, “Defer BlindPay configuration and homologation to E3”. Nenhum checkbox marcado.

- [ ] **M1.1** Configurar e confirmar contrato/sandbox do parceiro, natureza de custódia, titular da wallet externa e acesso API. *Recebe configuração BlindPay de E0/M2: validar instância development antes de mutações, credenciais privadas por ambiente e versão API/SDK. MCP é opcional, somente se necessário ao fluxo de implementação; não é requisito para REST. Revalidar evidências históricas antes de reutilizá-las.*
- [ ] **M1.2** Confirmar BRL/Pix entrada e saída, USDC Solana, limites, spread/fees, reembolsos, instruções bancárias e disponibilidade real.
- [ ] **M1.3** Especificar KYC/KYB, país/tipo de cliente, consentimento e tratamento de recusa/expiração de credencial. *Inclui configurar aceite hospedado de termos com comprovante tos_id, validade/renovação da sessão e consentimento real do titular; confirmação em chat ou HTTP 200 não substitui recibo. Não copiar tokens/URLs de sessão para documentação pública.*
- [ ] **M1.4** Definir tabela de corredores habilitados por `country`, `currency`, `rail`, `direction`, `token`, `chain`; default deny.

**Critérios M1:** pelo menos um corredor BRL/Pix + Solana testado ou bloqueio declarado; documentação e comportamento observados não divergentes; responsabilidades de custódia e compliance registradas; nenhum suporte mundial prometido. Evidência: matriz + traces sanitizados + revisão; aceite explícito.

### M2 — Pay-in até wallet externa

**Escopo recebido de E0/M2.2 (24/10/2026, D-E3-1):** configurar cadastro/vínculo de cliente e wallet externa após E3/M1, cotar Pix, observar crédito USDB/devnet em sandbox e reconciliar evidências de provedor/cadeia, incluindo webhooks assinados, expiração, duplicação e falha/reembolso. USDC real continua condicionado ao ambiente/aceites de produção, sem substituição silenciosa de mint. Os testes transferidos ficam nos subitens M2.1–M2.4 e nos critérios M2 abaixo; pendentes, sem aceite herdado de E0. Evidência futura deverá complementar o preflight histórico; WORKLOG da transferência.

- [ ] **M2.1** Implementar cadastro de cliente/conta no provedor e vínculo a wallet criada em E1.
- [ ] **M2.2** Criar e expor quote de depósito e instruções de pagamento de forma autenticada, sem receber Pix na AskHuman.
- [ ] **M2.3** Validar assinatura e eventos do provedor, reconciliação com recebimento Solana e tolerância a webhooks duplicados/fora de ordem.
- [ ] **M2.4** Testar pagamento insuficiente, moeda diferente, quote expirada, usuário bloqueado, origem externa indevida e rede incompatível.

**Critérios M2:** sandbox end-to-end prova que depósito bancário gera tokens na wallet do titular e somente então crédito disponível; dois webhooks não duplicam saldo; KYC `pending` bloqueia instrução proibida; falhas recuperáveis têm status correto. Evidência: trace bancário sanitizado + tx sandbox + SQL; aceite explícito.

### M3 — Payout da carteira do especialista para banco

**Escopo recebido de E0/M2.2 (24/10/2026, D-E3-1):** configurar conta de destino e autorização Solana do candidato, provar saída bancária simulada, tratar expiração, delegação residual e retorno de tokens. Resolver em sandbox as divergências registradas entre guias e OpenAPI (rota Solana e reutilização de allowance). Os subitens/critério M3 e a conciliação M4 continuam obrigatórios; não executados nem aceitos por esta transferência. Referência: matriz de provedores e WORKLOG.

- [ ] **M3.1** Implementar seleção de bank account verificada e quote com líquido/tarifa/câmbio/expiração.
- [ ] **M3.2** Integrar autorização Solana de valor exato emitida pelo parceiro, com assinatura titular ou delegação explicitamente aprovada; integrar E2 se precisar taxa SOL.
- [ ] **M3.3** Criar payout idempotente e rastrear `processing`, `on_hold`, `completed`, `failed`, `refunded` por webhook e polling de reconciliação.
- [ ] **M3.4** Tratar quote vencida entre preparar delegação e criar payout: não ampliar permissão, não reaproveitar quote e não deixar allowance residual sem tratamento.

**Critérios M3:** um pagamento de teste comprovadamente chega no banco de sandbox e muda `paid_to_bank` somente com evidência do parceiro; saque não excede o saldo livre real; falha/refund retorna token ao dono; nenhuma chamada repetida faz dois saques. Evidência: provider IDs, txs, conciliação, testes negativos; aceite explícito.

### M4 — Conciliação, observabilidade e UX

**Rastreabilidade da transferência (24/10/2026, D-E3-1):** webhooks, status/reembolso e retomada específicos BlindPay recebidos de E0/M2 serão verificados em M4.1/M4.4 e no critério M4, juntamente com M2.3/M3.3. O contrato/eventos genéricos de fundação continuam em E0/M3; esta nota não transfere nem dispensa esse trabalho. Configuração e homologação fiat permanecem pendentes nesta etapa.

- [ ] **M4.1** Criar rotina de reconciliação independente por provider e chain, retomável após reinício e com trilha manual de incidentes.
- [ ] **M4.2** Separar views `Earned`, `wallet_balance`, `available_to_withdraw`, `payout_processing`, `paid_to_bank`, com datas e moeda.
- [ ] **M4.3** Exibir valores de cotação antes de confirmar, inclusive câmbio, taxas, minimo de saque e prazo informados pelo provider; fallback a indisponível sem taxa inventada.
- [ ] **M4.4** Executar testes de fraude, webhooks forjados, `on_hold` prolongado, banco inválido, revogação de consentimento e provider outage.

**Critérios M4:** três estados distintos comprovados (on-chain liquidado, saída em processamento, recebido no banco); nenhuma discrepância contábil sem alerta; experiência de Pix/conta acessível em celular; UI antiga de `Earned` não soma saldo de compradores. Evidência: testes E2E e auditoria de reconciliação; aceite explícito.

## 5. Decisões ainda pendentes

Pagamento diretamente a uma conta bancária **sem wallet do especialista**, saques periódicos e suporte global devem ser PRDs posteriores ou aditivos após provar as garantias do caso wallet externa. Não confundir o saque bancário com `settle` de consultas. Revisão regulatória e contratos do parceiro continuam pré-requisitos para produção real.
