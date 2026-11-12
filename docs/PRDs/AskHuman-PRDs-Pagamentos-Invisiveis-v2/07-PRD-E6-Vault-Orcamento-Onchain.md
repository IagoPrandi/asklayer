# PRD E6 — Cofre de orçamento on-chain para agentes de IA

> **Current checkout context (2026-11-02):** This documentation package was brought from the financial branch; its E0 implementation and evidence remain on that branch and are not integrated in this checkout. Financial development remains paused. The Telegram Mini App was subsequently archived; references below are historical and do not reactivate its scope. Historical acceptance remains limited to its recorded scope.

**Produto:** AskHuman · **Data:** 2026-10-23

**Status da execução:** Não iniciado; milestones não iniciados.

**Estado da especificação:** Proposta; aceite de implementação pendente.

**Dependências:** E0, E1, E4; E5 não é requisito do protocolo. **Mudança estrutural:** novo programa/instruções Anchor e integração com escrow atual, que requer revisão e migração explícita.

## 1. Objetivo

Transformar a autorização de gasto do agente em **limite financeiro imposto pela Solana**, não apenas pela política do backend: o usuário deposita um valor fixo em USDC em um vault PDA; um agente autorizado somente pode comprometer parcelas em consultas AskHuman; valores livres podem ser recuperados pelo titular; fundos de consultas em andamento seguem protegidos pelas regras do escrow.

## 2. Invariantes on-chain

1. **Conservação:** total depositado + reembolsos efetivos = saldo livre + saldo comprometido + pagamentos liquidados + retiradas + taxas efetivamente pagas, sem dupla contagem. Descrever contas e arredondamentos em base units.
2. **Propriedade:** cada vault tem `owner`, `mint`, `network`, `policy_version`, `authorized_executor`, `valid_until`, `nonce`, total e estado; ninguém pode mudar owner sem caminho de controle do próprio titular.
3. **Gasto limitado:** nenhum comprometimento maior que saldo livre/teto por operação; no máximo um compromisso por `request_id/call_id/round`, com cálculo atômico e mesmo programa beneficiário/mint.
4. **Destinatários restritos:** `spend` só financia escrows válidos do programa permitido; não permite `transfer` livre, alteração de fee recipient ou saque para wallet do agente/AskHuman.
5. **Sem resgate de dinheiro comprometido:** `revoke` impede novos compromissos; `withdraw` só movimenta saldo livre. Reembolso de consulta encerrada retorna ao vault do mesmo usuário, sem tomar a rota de fundos de outro comprador.
6. **Finalidade da liquidação:** resposta só liberada após `settle` finalizado; cobrança/fee como no PRD vigente, sem liberação unilateral por evento bancário.
7. **Regras de tempo:** deadline de escrow já existente (≤24h) continua válido; validade da autorização de novas consultas é independente do prazo de liquidação de consultas já abertas.
8. **Program upgrades:** chave de atualização/governança não pode ser ignorada como risco; política de multisig/timelock ou imutabilidade avaliada antes de valores reais.

## 3. Atenção à compatibilidade com o programa existente

O atual `open_call` exige assinatura do **comprador** e transfere tokens do comprador para o escrow. **Um vault PDA não é uma carteira comum e não deve ser tratado como drop-in dessa instrução**. São alternativas a especificar e testar: instrução nova `open_call_from_vault` que faz CPI com assinatura PDA e valida origem/destino; versão nova de `open_call` que aceita origem programática controlada; ou integração em programa unificado. A escolha exige verificação do código Anchor, contas, seeds, security boundaries e programa compilado. Não alterar bytecode e assumir compatibilidade sem teste.

**Reembolso:** modificar/estender o contrato para registrar `refund_destination = vault_token_account` e comprovar que, na liquidação/reembolso, USDC retorna ao vault correto. Se a wallet principal do usuário for mantida como `buyer` no escrow enquanto o vault financia, existe risco de reembolso ao destino errado; bloquear esse desenho até resolver owner/refund on-chain.

## 4. Arquitetura e dados

```text
Owner wallet -- deposit(amount) --> BudgetVault PDA / USDC token account
                                     │
                     grant/revoke executor + max_per_call + expiry
                                     │
Agent signer -- spend(call,round,quote_hash,amount) --> Escrow PDA
                                     │                 ├─ settle → expert+fee
                                     │                 └─ refund → BudgetVault
Owner wallet <-- withdraw(free_only) -┘
```

Estado on-chain proposto: `Vault{owner,mint,policy_hash,executor,expires_at,total_deposited,total_withdrawn,total_committed,total_settled,status,nonce}` mais `VaultCommitment{vault,call_id,round,escrow,amount,status}` ou PDA equivalente. Ajustar modelo para não crescer sem limite e rent excessivo; histórico imutável em eventos/contas mínimas verificáveis. Backend mantém espelho para UX, nunca autoritativo para gastar. Evitar manter balanço cumulativo falso se token account for transferido por instrução externa: travar owners/authority do token account à PDA e restringir caminhos.

## 5. Milestones e submilestones

### M1 — Modelo formal e compatibilidade Anchor

- [ ] **M1.1** Ler bytecode/código atual de `open_call`, `settle`, `refund`, `Config`, PDA seeds e token authorities; mapear poderes de `authority`/upgrade.
- [ ] **M1.2** Especificar instruções `create_vault`, `deposit`, `grant_executor`, `revoke_executor`, `fund_call`, `receive_refund`, `withdraw_free` e respectivos signers/contas; nomes provisórios.
- [ ] **M1.3** Provar como `fund_call` cria escrow com PDA como fonte e com destino de reembolso correto; revisar CPI/privilege escalation e limites de 24 horas.
- [ ] **M1.4** Produzir máquina de estados/contabilidade por commitments e vetores numéricos em base units.

**Critérios M1:** fluxo integral formalmente possível com assinatura PDA; inexistência de `transfer` livre por executor; refund destinatário inequívoco; riscos da `authority` e upgrade explicitados; vetores de conservação aprovados. Evidência: spec contas/instruções, model review e aceitação explícita.

### M2 — Contrato do vault e invariantes

- [ ] **M2.1** Implementar programa Anchor versionado em local validator, incluindo seeds únicas, constraints de owner/mint/token program e controle de access.
- [ ] **M2.2** Implementar depósitos e retiradas livres com testes de valores exatos, `u64/u128` overflow, arredondamento, dupla execução e limites temporais.
- [ ] **M2.3** Implementar grant/revoke de executor e garantias contra troca silenciosa de owner/policy.
- [ ] **M2.4** Cobrir cenários adversariais: vault alheio, signer falso, token account falso, mint diverso, PDA adulterado, executor expirado e nonce reutilizado.

**Critérios M2:** invariante de conservação passa em vetores determinísticos, fuzz/property tests; todos os ataques acima bloqueados; nenhuma conta falsa aceita; usuário retira exatamente os fundos livres. Evidência: testes Anchor/validator com tx; aceite explícito.

### M3 — Integração do vault ao escrow

- [ ] **M3.1** Implementar instrução/programa de funding capaz de acionar `open_call` sem assinatura irrestrita de wallet principal; validar payload `quote_digest` e autenticação do executor.
- [ ] **M3.2** Snapshot de beneficiários/fundo/taxa/deadline e reserva atômica por rodada, sem criar dois compromissos sob concorrência.
- [ ] **M3.3** Liquidar resposta e reconciliar saldo `settled`; testar refund on-chain de volta ao vault correto, mesmo após revogar executor.
- [ ] **M3.4** Implementar múltiplos vaults simultâneos sem mistura e regressão de E4/per-operation usando wallet diretamente.

**Critérios M3:** dois usuários e dois vaults não misturam funds; execução e refund preservam conservação e autoria; `revoke` não impede settlement/refund devido; não é possível depositar para escrow com beneficiário não autorizado. Evidência: local validator/escrow end-to-end; aceite explícito.

### M4 — Backend/MCP e experiência

- [ ] **M4.1** Criar vínculo vault ↔ `owner_principal`/wallet e sessões MCP; `start_session` aceita tipo `vault_backed` sem destruir modo legado.
- [ ] **M4.2** Implementar `fund_vault`, `withdraw_free` e limites na UI autenticada; agente pode gastar mas não pedir retirada para si.
- [ ] **M4.3** Implementar reconciler para comparar posições vault/escrow/ledger após restart, tx finalizadas e reembolsos atrasados.
- [ ] **M4.4** Demonstrar até 3 consultas dentro de orçamento, bloqueio da quarta, revogação, saque livre e encerramento sem perder compromissos.

**Critérios M4:** um fluxo de estudo completo realizado sem aprovação a cada rodada após depósito; valor final no wallet do usuário e do especialista consistente; nenhuma resposta não liquidada exposta; status não inventado na API. Evidência: E2E real local/devnet, UX e aceitação explícita.

### M5 — Auditoria, governança e migração

- [ ] **M5.1** Revisão externa das instruções financeiras e do código de upgrade do escrow, no mínimo antes de dinheiro real.
- [ ] **M5.2** Definir timelock/multisig ou configuração imutável segura, procedimentos de pausa e recuperação sem movimentação discricionária de fundos dos titulares.
- [ ] **M5.3** Auditar custo/rent, compute budget, versionamento/migração de vault e contas inativas.
- [ ] **M5.4** Testar migration guard: vaults antigos, ordens pendentes, compatibilidade de programas e impossibilidade de rollback destrutivo.

**Critérios M5:** vulnerabilidades críticas/altas resolvidas e verificadas, chaves/governança documentadas, invariantes preservadas em upgrade, plano de emergência capaz de resguardar fundos sem custódia livre. Evidência: parecer independente e aceite explícito.

## 6. Fora do escopo

Empréstimo, rendimento, stablecoin sintética, custódia de conta bancária, assinatura aberta por agente, `payout` Pix automático e pagamento ponderado entre especialistas. A vault não revoga obrigações já compromissadas, mesmo que o usuário tenha parado a investigação.
