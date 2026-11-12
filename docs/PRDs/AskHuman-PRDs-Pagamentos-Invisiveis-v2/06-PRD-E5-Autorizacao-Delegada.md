# PRD E5 — Autorização prévia e assinatura delegada para agentes

> **Current checkout context (2026-11-02):** This documentation package was brought from the financial branch; its E0 implementation and evidence remain on that branch and are not integrated in this checkout. Financial development remains paused. The Telegram Mini App was subsequently archived; references below are historical and do not reactivate its scope. Historical acceptance remains limited to its recorded scope.

**Produto:** AskHuman · **Data:** 2026-10-23

**Status da execução:** Não iniciado; milestones não iniciados.

**Estado da especificação:** Proposta; aceite de implementação pendente.

**Dependências:** E4 aprovado; E1/2. **Não substitui:** o vault on-chain da E6 nem autoriza saque fiduciário automático.

## 1. Objetivo

O usuário concede uma permissão revogável ao agente para financiar consultas **sem confirmar cada rodada**, dentro de um escopo verificável. O agente jamais recebe a chave principal da carteira; a execução passa por um serviço de autorização isolado, com política aplicada antes de cada assinatura e registro auditável da intenção, consumo e resultado.

## 2. Modelo de segurança e escolha

**Candidato inicial:** Privy Session Signers / chaves de autorização com políticas na Solana. A Privy documenta controles por programa, instruções e parâmetros; **não presumir suporte a limite cumulativo por período na Solana** só porque existe política de valor por operação. Cada regra declarada deve ter prova de implementação no mecanismo de assinatura ou on-chain.

### Modos de restrição

- **Criptográfico/assinador:** só assinar transação cujo programa/mint/escrow/beneficiário/valor/deadline correspondam à allowlist e à política; chave delegada sem autoridade para exportar chave do titular, alterar política ou transferir SPL livremente.
- **Contábil adicional:** PostgreSQL reserva orçamento por operação sob lock; útil para concorrência e UX, **insuficiente sozinho** para conter assinatura externa ou chave delegada que possa realizar transferências fora do serviço.
- **Conservador sem teto cumulativo on-chain:** não anunciar garantias absolutas de teto global. Bloquear a opção autônoma de alto valor até haver restrição cumulativa enforceable ou usar uma carteira/subconta isolada com saldo limitado e controle adequado; E6 é a solução preferencial.

Autorização separa `who` (principal + agent identity), `what` (somente `open_call` para AskHuman), `how much` (teto por operação e orçamento total aprovado), `when` (validade), `to whom` (escrow e expert congelados na quote) e `how to revoke` (revogação da policy e do signer). `agent_id` fornecido livremente no payload não autentica o agente: o serviço deve derivá-lo de credenciais protegidas.

## 3. Fluxo e interfaces

```text
Usuário logado → consentimento de política (limites, prazo, agente, contratos)
                           │
                           ▼
      Wallet owner autoriza sessão / chave delegada / policy
                           │
                           ▼
Agente autenticado → MCP start_session/ask_expert → Quote validada
                           │
                  Authorization Service
           confere signer + policy + orçamento + anti-replay
                           │
               signAuthorizedTransaction
                           │
                     Escrow Solana
                           │
                  settle/refund + ledger
```

**Contratos:** `POST /finance/authorizations` cria rascunho; `POST .../activate` exige aprovação do titular na UI; `GET ...` mostra saldo/escopo; `POST .../revoke` autentica titular e bloqueia novos compromissos. Endpoints são propostas, sujeitos a gate E0. MCP não ganha endpoint que recebe material de chave privada. `spend_authorizations` guarda `policy_digest`, `provider_signer_ref`, `valid_until`, `per_operation_cap`, `remaining_logical`, `revoked_at`, `agent_identity`, `scope` e versão.

## 4. Milestones e submilestones

### M1 — Consentimento, identidade do agente e política

- [ ] **M1.1** Definir principal autenticado do agente (vínculo MCP/usuário, proof de sessão, expiração, revogação) sem confiar em agentId arbitrário.
- [ ] **M1.2** Definir política versionada de programa, wallet, ativo, destino, valor por chamada, prazo, número de chamadas e sessões.
- [ ] **M1.3** Exibir no web o escopo exato da autorização, riscos, data de expiração e capacidade de revogar.
- [ ] **M1.4** Implementar eventos `requested`, `activated`, `revoked`, `expired`, auditoria de ator e hash, com chave única de pedido.

**Critérios M1:** consentimento comprovável e limitado; nenhuma autorização ativa por seleção silenciosa; agente A não utiliza autorização do agente B; revogação futura visível ao usuário. Evidência: testes de contrato, UI e segurança; aceite explícito.

### M2 — Signer delegado com política verificada

- [ ] **M2.1** Criar session signer/authorization key em modo permitido pela Privy, com chaves segregadas do servidor web e sem exportar a chave principal.
- [ ] **M2.2** Demonstrar assinatura autorizada de `open_call` para escrow conhecido, mint/beneficiário e teto por operação.
- [ ] **M2.3** Testar bloqueio de instrução `TransferChecked` livre, novos programas, endereço de fee não aprovado e conta writable extra.
- [ ] **M2.4** Registrar quais restrições são aplicadas na infraestrutura da Privy, no backend e no programa, com prova separada de cada uma.

**Critérios M2:** a chave delegada **não** pode transferir para destinatário arbitrário nem exceder valor permitido por transação; um programa alternativo é recusado; falha de política bloqueia assinatura; não atribuir a Solana políticas cumulativas sem demonstração. Evidência: transações recusadas e testes de policy; aceite explícito.

### M3 — Orçamento lógico seguro e reconciliação

- [ ] **M3.1** Vincular signer/authorization_id ao `start_session` já existente e reserva sob transação/lock por `request_id` e `round`.
- [ ] **M3.2** Implementar limite de gasto em serviço, reserva pessimista para tx desconhecida e liberação somente após evidência de `refund/absence` finalizados.
- [ ] **M3.3** Exercitar duas consultas concorrentes com somente orçamento para uma, reinício após broadcast e retry com a mesma intenção.
- [ ] **M3.4** Demonstrar expiração/revogação enquanto tx está em voo, preservando consulta já financiada e impedindo nova transação.

**Critérios M3:** sem reserva dupla; gasto contabilizado uma vez; revogação impede assinaturas futuras; não promete retirar escrow já financiado; inconsistência de RPC não libera orçamento. Evidência: concorrência e local validator; aceite explícito.

### M4 — E2E de agente autônomo e limites honestos

- [ ] **M4.1** Agente executa consulta inicial e follow-up autorizado sem interromper conversa, retornando estado/resposta conforme contrato.
- [ ] **M4.2** Rejeitar explicitamente gasto acima de limite, fora da finalidade, fora do prazo e usuário não correspondente, com orientação para nova autorização.
- [ ] **M4.3** Revisar UX de gerenciamento, interrupção e revogação; não exibir autorização ativa depois de encerramento.
- [ ] **M4.4** Threat model e revisão de compatibilidade com as regras atuais de validade, escrow e orçamento.

**Critérios M4:** um fluxo positivo com duas rodadas e quatro negativos (excesso, prazo, agente errado e revoke); nenhuma chamada paga sem cobertura financeira; limites residuais de risco explicitados e aprovados. Evidência: gravação e relatórios; aceite explícito.

## 5. Restrições de lançamento

Sem comprovar limite cumulativo de gasto na infraestrutura/contrato, habilitar somente políticas de baixo risco, com saldo restrito e guardrails testados, se o responsável aceitar o risco; para garantia técnica de orçamento máximo, usar E6. Autorizações para payout Pix, janela de identidade paga e transferência externa são fluxos distintos que **não** reutilizam este signer.
