# PRD E2 — Patrocínio de taxas Solana sem SOL para participantes

> **Current checkout context (2026-11-02):** This documentation package was brought from the financial branch; its E0 implementation and evidence remain on that branch and are not integrated in this checkout. Financial development remains paused. The Telegram Mini App was subsequently archived; references below are historical and do not reactivate its scope. Historical acceptance remains limited to its recorded scope.

**Produto:** AskHuman · **Data:** 2026-10-23

**Status da execução:** Não iniciado; milestones não iniciados.

**Estado da especificação:** Proposta; aceite de implementação pendente.

**Dependências:** E0 e E1. **Fornecedor candidato:** Kora ou paymaster/sponsor compatível; não obrigatório se solução mais simples cumprir todos os critérios.

## 1. Objetivo

Remover a necessidade de comprador e especialista adquirirem SOL. Um patrocinador paga a taxa de rede, sem receber poder para movimentar tokens dos participantes. A AskHuman mantém rastreabilidade do gasto operacional; patrocínio de taxa **não** significa transação gratuita economicamente ou ausência de aluguel de contas.

## 2. Funcionamento

```text
Operação autorizada → construtor de transação estrita → simulador/policy validator
                                  │                           │
                                  │       confirma fee payer, instruções, contas,
                                  │       token, compute, limites e destinatários
                                  ▼                           ▼
                          Wallet do titular            Fee Sponsor (Kora)
                            assina tokens                 assina taxa SOL
                                  └──────── transação atômica ────────► Solana
```

**Invariantes:** coassinatura do sponsor não amplia poder sobre o saldo; usuário não paga SOL; sponsor somente assina instruções permitidas e com limites. A transação final assinada contém **exatamente** as instruções aceitas; o sponsor não pode inserir transferência extra. Cobrar USDC por patrocínio exige cotação e consentimento à cobrança. O orçamento financeiro da consulta e orçamento operacional do sponsor são distintos.

## 3. Requisitos e configuração

- **RF01:** adaptador `FeeSponsor` com `quoteFee`, `validate`, `sponsor`, `getStatus`; escolher Kora vs. sponsor local após decisão E0.
- **RF02:** allowlist de `program_id`, instruções, mints, compute budget, destinatários e contas writable; bloquear programas desconhecidos, memo/priority fee excessivos e mudança de envelope após autorização.
- **RF03:** contabilidade `fee_sponsorships` por operação, assinaturas, lamports de taxa base/prioritária, rent, reembolso de rent quando aplicável e financiador.
- **RF04:** limite por carteira/conta, global e temporal de patrocinador, antifraude/rate limits e alerta de saldo mínimo SOL.
- **RF05:** sponsor atua em `open_call`, `settle`, `refund`, wallet creation/ATA quando aplicável, assinatura de payout Solana e checkout da janela, **somente após testar a compatibilidade de cada instrução**.
- **RF06:** não presumir que sponsor de transação pagará rent de PDA/ATA. Cotação deve identificar o pagador e custo real, preservando as regras de rent existentes.
- **RF07:** assinatura co-participante e `recentBlockhash` com ordem correta; expiração não permite reutilizar assinatura em transação regenerada sem a autorização exigida.

## 4. Milestones e submilestones

### M1 — Seleção da estratégia e políticas

- [ ] **M1.1** Comparar fee payer próprio vs. Kora (assinaturas, API, contratos, infra, permissões, disponibilidade e custo).
- [ ] **M1.2** Congelar instruções permitidas de pagamento existente (`open_call`, `settle`, `refund`) e definir envelope canônico de patrocínio.
- [ ] **M1.3** Definir política de limites para taxa, compute units, prioridade, rent e quem financia cada modalidade.
- [ ] **M1.4** Configurar ambientes isolados, signer segregado e proteção da credencial do patrocinador.

**Critérios M1:** matriz documentada de instruções com allowlist/denylist, fraude por transação simulada e custos atribuídos; sponsor não recebe chave da wallet do participante; seleção justificada e testada em devnet/local validator. Evidência: configs sanitizados + simulações; aceite explícito.

### M2 — Patrocínio de transações válidas

- [ ] **M2.1** Implementar adaptador e fluxo de composição/assinatura compatível com o construtor atual; não alterar bytecode de escrow apenas por UX.
- [ ] **M2.2** Demonstrar depósito da wallet com USDC de teste e zero SOL do comprador, respeitando quote e orçamento autorizado.
- [ ] **M2.3** Demonstrar `settle` e `refund` patrocinados onde viável, incluindo contas de token inexistentes.
- [ ] **M2.4** Persistir referência da operação antes de transmitir; reconciliar finalização e taxas efetivas.

**Critérios M2:** pelo menos um ciclo completo pago e um reembolso em devnet/local validator sem SOL no comprador; conservação do cofre; resposta só liberada após `settle` finalizado; nenhuma taxa duplicada em retry; consumo operacional explicado. Evidência: explorer/traces e testes; aceite explícito.

### M3 — Negativos, proteção contra abuso e falhas

- [ ] **M3.1** Testar assinatura de transação que altera destinatário, mint, fee payer, instruction data ou conta writable.
- [ ] **M3.2** Testar sponsor sem SOL, RPC indisponível, blockhash vencido, assinatura negada, limite de taxa excedido e transação desconhecida.
- [ ] **M3.3** Testar 50 requisições simultâneas, rate limit e quota sem patrocinador pagar instruções não autorizadas.
- [ ] **M3.4** Reconciliação de tx enviada com HTTP perdido; proibir ressign/rebroadcast cego de operação que possa ter finalizado.

**Critérios M3:** ataques bloqueados antes da assinatura do sponsor; falhas fechadas sem débito de token não autorizado; alertas corretos; sem segundo pagamento para mesma consulta. Evidência: suíte adversarial e simulação; aceite explícito.

### M4 — UX, operações e regressão

- [ ] **M4.1** Ocultar requisitos de SOL na jornada comum; exibir taxas econômicas totais e custo bancário/cambial separadamente quando aplicáveis.
- [ ] **M4.2** Criar dashboard operacional com saldo SOL sponsor, lamports gastos, rent e limites por período.
- [ ] **M4.3** Implementar feature flag e desligamento que **não** permita a entrega da resposta sem depósito/settle por falha do sponsor.
- [ ] **M4.4** Regressão do checkout legado e modo gratuito.

**Critérios M4:** usuário conclui fluxo sem saber possuir SOL; operador observa gastos de patrocínio sem ler PII; desligamento é explícito; fluxos antigos preservados. Evidência: UX/E2E e revisão do custo real; aceite explícito.

## 5. Pendências

A escolha entre patrocínio integral, taxa embutida no preço e taxa paga em USDC permanece decisão comercial. Confirmar custos de abertura/fechamento de contas e se Kora suporta cada transação especial; evitar promessa universal antes do teste.
