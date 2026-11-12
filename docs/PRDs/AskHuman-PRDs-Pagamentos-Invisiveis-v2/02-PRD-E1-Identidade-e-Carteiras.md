# PRD E1 — Identidade autenticada e carteira Solana invisível

> **Current checkout context (2026-11-02):** This documentation package was brought from the financial branch; its E0 implementation and evidence remain on that branch and are not integrated in this checkout. Financial development remains paused. The Telegram Mini App was subsequently archived; references below are historical and do not reactivate its scope. Historical acceptance remains limited to its recorded scope.

**Produto:** AskHuman · **Data:** 2026-10-23

**Status da execução:** Não iniciado; milestones não iniciados.

**Estado da especificação:** Proposta; aceite de implementação pendente.

**Dependência:** E0 aprovado. **Mudanças específicas:** evolui o onboarding/carteira do Mini App; pré-cadastro landing continua sem wallet.

## 1. Objetivo

Criar e recuperar uma carteira Solana **controlada pelo participante** sem seed phrase obrigatória, extensão Web3 ou cadastro blockchain explícito. Privy é o candidato inicial, sujeito à prova de controle/recuperação. O vínculo é `AskHuman principal → ID autenticado no provedor → wallet estável`, nunca derivado do e-mail.

## 2. Jornada e regras

Pré-cadastro → análise/aprovação → login autenticado por e-mail/OAuth/passkey → consentimento e confirmação do titular → provisionamento automático e idempotente da carteira → vinculação ao perfil. Especialista gratuito que apenas busca clientes não precisa carteira até necessitar de movimentação financeira; comprador também recebe wallet no primeiro acesso a pagamento, não necessariamente na primeira visita anônima. **Nenhum depósito acontece na criação.**

O e-mail permite entrar na conta; não gera chave privada. Mudanças de e-mail, autenticação por outro provedor e recuperação preservam `wallet_id` e endereço. Login via Telegram requer validação de `initData` pelo backend e vínculo explícito a uma identidade financeira; número de WhatsApp declarado, JID ou chat Reply não provam controle de carteira.

## 3. Arquitetura e dados

```text
Login autenticado → Principal Resolver → wallet.createOrGet(user_principal)
                                        │
                                        ├─ provider_user_id + owner authorization
                                        ├─ wallet_address (Solana + environment)
                                        └─ consent + proof + audit event

PostgreSQL: financial_wallets + wallet_links + wallet_authorization_events
```

Definir contrato `WalletProvider` com `createOrGet`, `get`, `proveControl`, `signAuthorizedTransaction`, `revokeSession`, `getRecoveryOptions`; os métodos de assinatura só serão habilitados na E4/E5. Não guardar seed nem signing key em banco da AskHuman. Wallets anteriores (`experts.wallet_address`) continuam válidas e só são substituídas após prova de posse e confirmação explícita, sem redirecionar cotação já criada.

### Requisitos técnicos

- **RF01:** `UNIQUE(provider,provider_user_id,network)` e `UNIQUE(network,address)` conforme regras do provedor; criação concorrente retorna a mesma wallet.
- **RF02:** `control_model=user_controlled` exige prova real de ownership/quorum; nome do campo no banco não substitui evidência do provedor.
- **RF03:** token de login com vida curta, replay protection, CSRF/origin em mutações, MFA/step-up para troca de wallet, delegação ou exportação.
- **RF04:** e-mail editado não altera wallet; desvincular método de login exige canal alternativo verificado para evitar lockout.
- **RF05:** recovery e portabilidade têm comportamento documentado, inclusive indisponibilidade do provedor e encerramento de conta.
- **RF06:** separar wallet de comprador e de especialista conforme titularidade/uso sem fabricar identidades Telegram para especialista WhatsApp.
- **RF07:** carteira e saldo não entram no catálogo público de especialistas, nem na saída MCP; endereço on-chain é pseudônimo público, não anonimato garantido.

## 4. Milestones e submilestones

### M1 — Identidade financeira e vínculo de contas

- [ ] **M1.1** Definir `principal_id` estável e mapeamentos autenticados para contas existentes Telegram e WhatsApp.
- [ ] **M1.2** Definir elegibilidade de criação (primeiro login financeiro, após aprovação quando aplicável) e consentimento versionado.
- [ ] **M1.3** Criar migrações aditivas e API autenticada de leitura de `wallet_status`, sem alterar o wallet legado até migração confirmada.
- [ ] **M1.4** Testar colisões, troca de e-mail, vinculação cruzada maliciosa e concorrência de primeiros logins.

**Critérios M1:** mesma pessoa autenticada preserva carteira ao alterar e-mail; contas de pessoas distintas nunca se fundem por telefone/e-mail autodeclarado; draft não cria carteira; `expert_id` prévio e histórico mantidos. Evidência de testes e SQL; aprovação explícita.

### M2 — Adapter e provisionamento Privy

- [ ] **M2.1** Configurar ambiente sandbox, SDK e controles de owner/authorization/recovery com versões fixadas.
- [ ] **M2.2** Implementar `createOrGet` idempotente com chave persistida e confirmação do provedor.
- [ ] **M2.3** Resolver login/web com wallet invisível; autenticar a sessão sem expor segredo/token nas URLs e logs.
- [ ] **M2.4** Implementar tratamento de timeout do provedor, `wallet_pending`, retorno tardio e retomada sem segunda wallet.

**Critérios M2:** 10 logins repetidos e 2 simultâneos criam somente uma wallet por titular; conta recebe endereço Solana real em sandbox; nenhum backend possui chave privada da wallet do titular; falha de API produz `pending` e reconciliação, não novo provisionamento cego. Evidência: IDs mascarados, logs e teste E2E; aprovação explícita.

### M3 — Recuperação, titularidade e segurança

- [ ] **M3.1** Configurar e demonstrar recuperação via segundo fator/metodologia realmente suportada pelo modo escolhido.
- [ ] **M3.2** Validar portabilidade/exportação ou caminho alternativo aprovado, com step-up e alertas de segurança.
- [ ] **M3.3** Testar tentativa de assinatura sem consentimento e agente/servidor malicioso requisitando transferência para terceiro.
- [ ] **M3.4** Testar perda do provedor, alteração de login, suspensão de conta e revogação de sessão.

**Critérios M3:** usuário recupera acesso mantendo endereço; assinatura não autorizada não acontece; plano claro de recuperação quando exportação não for possível; modelo real de controle de carteira registrado e revisto. Evidência e aceite explícito.

### M4 — UI e compatibilidade com o produto

- [ ] **M4.1** Adicionar estados `Wallet ready`, `Setting up`, `Unavailable` no web/Mini App, sem forçar Web3 jargão.
- [ ] **M4.2** Oferecer dados avançados de endereço/cluster/portabilidade a pedido, sem tornar obrigatória sua visualização.
- [ ] **M4.3** Permitir wallet externa como alternativa e migração explícita, sem reatribuir histórico financeiro ou rounds existentes.
- [ ] **M4.4** Regressão landing gratuita, Telegram, WhatsApp e checkout devnet preservado.

**Critérios M4:** fluxo de conta completo sem extensão Phantom; recibo e histórico antigos intactos; sem carteiras para pre-registro pendente; acessibilidade mobile e estados negativos validados. Evidência: E2E e aceite explícito.

## 5. Bloqueios

Assinatura delegada, gasless, dinheiro real e saque só entram em E2–E5. A implementação E1 **não** permite ao backend assinar automaticamente pagamentos de qualquer valor.
