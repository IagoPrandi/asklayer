# PRD MACRO — AskHuman: Pagamentos Invisíveis, Agentes Autorizados e Solana sem Custódia Livre

> **Current checkout context (2026-11-02):** This documentation package was brought from the financial branch; its E0 implementation and evidence remain on that branch and are not integrated in this checkout. Financial development remains paused. The Telegram Mini App was subsequently archived; references below are historical and do not reactivate its scope. Historical acceptance remains limited to its recorded scope.

**Produto:** AskHuman
**Data:** 2026-10-23
**Status da execução:** Parcial — E0/M1 implementado, verificado e aceito em 24/10/2026; E0/M2.2–M2.4 aceitos no recorte documental, com M2.1 e provas wallet/sponsor pendentes. Configuração/homologação BlindPay pertencem a E3 e não bloqueiam E0. E0/M3–M4 e E1–E7 não iniciados; E0/M2 integral ainda não aceito.

**Estado da especificação:** Proposta de arquitetura e plano; aceite de implementação pendente.

**Escopo:** evolução financeira pós-MVP; não ativa pagamentos reais por si só.

**Continuidade:** implementação da evolução de pagamentos pausada por solicitação do usuário em 24/10/2026, até nova orientação. O estado técnico parcial e os aceites acima permanecem válidos; pendências E0–E7 não foram concluídas ou dispensadas. A avaliação da interação agente–especialista segue no fluxo gratuito. A pausa não desativa serviços ou altera compromissos financeiros existentes. Registro: WORKLOG, “Pause payment implementation and assess agent–specialist interaction”.

> **Relação com a documentação existente.** Este conjunto **complementa**, não reescreve, `PRD-MVP-Pagamentos-Solana.md`, `PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md`, `PRD-MVP-Mini-app-Telegram.md`, `PRD-MVP-Hackathon-Telegram.md`, `PRD-MVP-Integracao-WhatsApp.md`, `PRD-Melhoria-Interacao-Especialista-Agente.md`, `PRD-MVP-Avaliacao-de-Respostas.md` e `PRD-Landing-Pre-Cadastro-Especialistas.md`. Nenhum checklist anteriormente concluído é desmarcado ou usado como prova de que os novos fluxos funcionam em produção. Prevalece **somente após aceite explícito** para carteira, custódia, abstração de taxa, pagamento fiduciário e autorização financeira. Todo o restante continua vigente.

## 1. Contexto e problema

O MVP prova que um agente pode contratar um especialista via MCP, depositar um fundo em escrow Solana, receber uma resposta pelo Telegram e liberá-la somente após liquidação. Contudo, o comprador precisa de carteira com chave configurada no processo MCP e tokens em devnet; o especialista precisa informar uma carteira; pagamentos em dinheiro tradicional, saque, conversão e taxa de rede não são abstraídos. `start_session` limita gastos contabilmente, **mas não reserva USDC em um cofre financeiro reutilizável**. O contrato atual também confia à `authority` a escolha entre liquidar para beneficiários permitidos ou reembolsar enquanto o escrow está aberto.

O objetivo deste PRD é fazer com que usuários e especialistas possam pagar/receber em moedas e meios familiares, sem exposição obrigatória à blockchain, preservando a possibilidade de agentes de IA executarem operações **dentro de autorizações expressas e verificáveis**, sem custódia livre dos recursos de terceiros pela AskHuman.

## 2. Objetivos e provas exigidas

| ID | Objetivo | Prova mensurável |
|---|---|---|
| O1 | Carteira invisível e titularidade controlada | Conta aprovada faz login sem seed phrase; carteira provisionada uma única vez; e-mail alterado não troca wallet; usuário pode recuperar/exportar conforme modelo escolhido |
| O2 | Entrada e saída em moeda fiduciária | Pay-in e payout de teste completos, com cotação, taxas, câmbio, webhooks autenticados, conciliação, falha e retorno de fundos |
| O3 | Participante sem SOL | Depósito, saque e consulta funcionam com carteira do participante sem SOL, por patrocinador explícito, com limite de consumo de taxas |
| O4 | Aprovação individual | Agente recebe proposta; usuário aprova operação e preço específicos; assinatura limitada à cotação íntegra; recusa não move fundos |
| O5 | Autonomia pré-aprovada | Agente executa rodadas dentro de limite, duração, finalidade e usuário corretos; operação fora de política é recusada antes de assinatura e, na evolução on-chain, pelo contrato |
| O6 | Cofre reutilizável | Pré-financiamento limitado, reservas atômicas, gasto contabilizado uma vez, saldo livre sacável, compromissos irrecuperáveis antes do prazo devido |
| O7 | Não custódia livre | Nenhuma chave do backend transfere livremente fundos do usuário; programa só admite destinatários/regras autorizados; matriz de privilégios e testes adversariais auditados |
| O8 | Preservar produto | Chamada gratuita continua sem movimento financeiro; respostas pagas seguem retidas até `settle` finalizado; WhatsApp/Telegram não afetam autorização de gastos |
| O9 | Recuperação | Replays, callbacks duplicados, depósito confirmado com HTTP perdido, payout em análise e RPC intermitente não duplicam débito nem simulam sucesso |

**Não objetivos:** tornar Pix uma transação atômica com Solana; garantir ausência de custódia por *qualquer* provedor; prometer anonimato on-chain; criar token próprio de valor; converter tudo automaticamente sem cotação; implementar interfaces de pagamento x402/MPP; iniciar mainnet sem auditoria e revisão jurídica. MCP é a única interface de agentes aprovada para este escopo; a autorização e execução financeira permanecem serviços internos do AskHuman.

## 3. Decisões de arquitetura

- **D1 — Separação do patrimônio.** O dinheiro pertence ao comprador enquanto livre, fica sujeito a regras verificáveis do escrow enquanto comprometido e pertence ao especialista após liquidação. A taxa pertence à AskHuman **somente quando efetivamente liquidada**. A AskHuman não recebe depósitos de clientes em conta bancária própria nem carteira operacional de livre movimentação.
- **D2 — Carteira principal sob controle do titular.** Privy é **candidato**, não decisão contratual. A carteira é vinculada a uma identidade autenticada estável, não derivada do e-mail. Cadastro/aceite não concede ao backend poderes de saque. Criar no primeiro login autenticado após elegibilidade, não no pré-cadastro da landing.
- **D3 — Dois modos independentes de autorização.** `per_operation` exige aprovação explícita da transação/cotação atual; `pre_authorized` usa delegação restrita ou cofre on-chain, com limites. Um agente MCP nunca recebe a chave principal.
- **D4 — Restrições críticas na fronteira que realmente assina/move.** Rate limit ou `budget_remaining` no PostgreSQL não substituem política criptográfica; o registro off-chain é mecanismo adicional de reserva, conciliação e auditoria.
- **D5 — USDC real só em rede e mint explicitamente aprovados.** Devnet permanece com ativo de teste. Não chamar teste de USDC resgatável. Mainnet, mint, endereço de programa e chaves definidos em configuração isolada e aprovados em gate operacional.
- **D6 — Escrow por rodada preservado inicialmente.** Manter retenção, idempotência, tentativas, janela de resposta, `settle` finalizado, `refund` e um beneficiário no fluxo corrente. Pagamento fiduciário não muda, por si só, a regra de validação de resposta.
- **D7 — Fundos de terceiros não transitam pela tesouraria AskHuman.** Um parceiro pode deter custódia **dele**, com titularidade e responsabilidades contratuais identificadas; preferir carteiras externas controladas pelo usuário quando o objetivo for evitar custódia até por provedor.
- **D8 — On/off-ramp é uma perna independente.** Pix/ACH/SEPA e Solana nunca são tratados como uma transação global atômica; ledger registra os estados de cada perna, taxas, câmbio, beneficiário e possibilidade de reversão.
- **D9 — Taxas SOL são patrocinadas, não inexistentes.** A AskHuman/patrocinador pode pagar as taxas e embutir o custo economicamente; requer allowlist de instruções e orçamento de patrocínio. Aluguel/rent de contas é rastreado separadamente.
- **D10 — Fail closed financeiro.** Quote vencida, rede errada, política ausente, wallet desvinculada, verificação falha, webhook duvidoso e estado on-chain incerto não liberam resposta, não confirmam saldo e não autorizam gasto novo.
- **D11 — Independência dos canais.** Telegram e WhatsApp são canais de especialistas; autenticação para aprovação financeira ocorre em superfície web segura; nunca considerar Reply de chat ou `expert_id` não autenticado como assinatura monetária.
- **D12 — Evolução reversível e isolada.** Feature flags por ambiente/conta, migrações aditivas, backfill não destrutivo e rollback que não abandone cofres ou pagamentos pendentes.
- **D13 — MCP como única interface de agentes.** Não implementar x402 nem MPP. O agente usa exclusivamente as tools MCP para solicitar cotação, consulta, aprovação, follow-up e estados; `Authorization Service` e `Payment Orchestrator` executam internamente a lógica financeira. Um protocolo adicional de pagamento não é necessário para usar Solana nem para conceder autonomia sob autorização.

## 4. Arquitetura de referência

```text
COMPRADOR / ESPECIALISTA
  Login (email, OAuth, passkey; verificação do titular)
             │
             ▼
   Identidade AskHuman ──► Wallet Adapter (ex.: Privy, carteira do titular)
             │                        │ assina sob autorização
             │                        ▼
    Interface financeira         Fee Sponsor / Kora
    (web / Mini App)                  │ coassina taxa SOL
             │                        ▼
             ├──► Fiat Adapter ─► Provedor regulado de pay-in / payout ─► Banco/Pix
             │       │             (ex.: BlindPay, sujeito a elegibilidade)
             │       └──────────────► carteira USDC do titular
             │
AGENTE ─ MCP/HTTP ─► Consultation Service ─► Authorization Service
                           │                    │
                           │             sessão/quote/approval
                           │                    │
                           └────────► Payment Orchestrator ◄── Wallet Signer
                                            │
                                            ▼
                                  Solana Escrow (Anchor)
                                  ├── settle → expert wallet
                                  ├── fee    → AskHuman fee account
                                  └── refund → buyer/source owner
                                            ▲
                                opcional: Budget Vault PDA

PostgreSQL: identidade, vínculos, estado da consulta, autorizações,
ledger imutável de eventos, webhooks deduplicados, outbox e reconciliação
(não é a fonte de verdade do dinheiro on-chain nem do status bancário).
```

**Fontes de verdade por domínio:** identidade/autorização de conta: backend + provedor de autenticação; saldo on-chain/escrow/finalidade: Solana; transferência bancária: provedor de pagamento; consentimento e intenção de gasto: registros autenticados da AskHuman e prova de assinatura/política; validação de resposta: regras do produto existentes. Eventos de uma fonte não autorizam inferir estado final de outra.

### 4.1 Fluxos de dinheiro

**Entrada:** conta bancária do comprador → parceiro converte fiat → carteira USDC controlada pelo comprador → autorização → escrow por rodada. Somente depois de finalizado o depósito (e da inspeção de privacidade aprovada) encaminhar a pergunta.

**Saída:** escrow liquidado → wallet do especialista → cotação de saque → autorização da quantia exata → parceiro coleta tokens/converte → banco do especialista. Mostrar `paid_on_chain` antes de `paid_to_bank`, jamais como sinônimos.

**Reembolso:** falha de consulta → contrato reembolsa origem legitimada (comprador ou vault do comprador) → saldo on-chain disponível; retorno à conta bancária exige **payout separado** e taxas/cotação adicionais, com escolha/autorização conforme regras.

**Gratuito:** consulta gratuita → nenhuma reserva, pay-in, escrow, `settle` ou recibo monetário. Aplicam-se os gates de privacidade e de validade de respostas dos PRDs vigentes.

### 4.2 Modos de autorização e prioridades

1. `per_operation`: cada quote tem objeto canônico (`buyer_id`, `wallet`, `call_id`, `round`, `expert_id`, `mint`, `amount`, `fee`, `deadline`, `escrow_program`, `chain`, `policy_version`, `expires_at`, `digest`). Login não basta: confirmação autenticada e consentimento para **esta operação**; assinatura da transação exata.
2. `delegated`: autorização temporária e revogável (signer/serviço de assinatura separado); restrições por programa, instrução, contas, gasto por operação e expiração; teto cumulativo precisa ser imposto por mecanismo comprovado, não inferido de regras sem estado.
3. `vault`: usuário deposita limite real em PDA; contrato mantém orçamento disponível/comprometido/gasto e instruções limitadas; agente opera com chave delegada que **não** pode transferir livremente os ativos.

Aprovação prévia **não** é autorização para sacar por Pix, pagar identidade ou enviar tokens para terceiros. Cada família de movimentação tem escopo próprio e revogação independente.

## 5. Contratos de domínio e modelo de dados proposto

### 5.1 Tabelas (nomes propostos, migrações aditivas)

| Entidade | Campos essenciais / invariantes |
|---|---|
| `financial_wallets` | `id`, `principal_id`, `provider`, `provider_wallet_id`, `address`, `network`, `control_model`, `status`, `verified_at`; único por `(network,address)`; titular imutável sem fluxo autenticado de troca |
| `financial_provider_accounts` | IDs opacos KYC/conta do provedor, país, tipos de trilho, status, consentimento/termos; sem documento ou conta bancária em logs |
| `fiat_transfers` | `id`, `owner_id`, `direction`, `rail`, `fiat_currency`, `fiat_minor`, `token_mint`, `token_base_units`, `quote_id`, `expires_at`, `provider_id`, `status`, `idempotency_key`, `beneficiary_ref`, `refund_ref` |
| `financial_events` | apêndice imutável por evento/fonte, referência, hashes de payload e data; unicidade de ID externo + provedor; não duplicar PII |
| `spend_authorizations` | `owner_id`, `agent_principal`, `mode`, `policy_version`, `scope`, `limit_total`, `max_per_operation`, `valid_until`, `revoked_at`, `signature_ref`, `status` |
| `authorization_operations` | `request_id`, `authorization_id`, `quote_digest`, `call_id`, `round`, `amount`, `status`, `signature_ref`, `escrow_ref`; unicidade por request e rodada |
| `fee_sponsorships` | usuário, operação, patrocinador, limite, tx, lamports pagos, rent, status; sem acesso a saldo do participante |
| `budget_vaults` | endereço PDA, wallet titular, política, token, saldo on-chain reconciliado, version, nonce, limites |
| `reconciliation_runs` | origem (chain/banco/wallet), cursor, horário, divergências, reprocessamentos e evidências |

**Ledger:** registrar eventos e partidas financeiras reconciliáveis, nunca converter histórico de eventos em saldo disponível sem consultar as fontes pertinentes. Todas as quantias em inteiros de unidades mínimas; moeda, rede, mint, casas decimais, taxa e cotação guardados explicitamente. Histórico de wallets e endereços de beneficiários de cada rodada imutáveis após cotação.

### 5.2 Interfaces e compatibilidade

Preservar `get_consultation_context`, `start_session`, `get_session`, `end_session`, `ask_expert`, `send_followup`, `get_answer` e `stop_responses`. Acrescentar **sem remover contratos**: `payment.authorization.required` no retorno financeiro do MCP; APIs web autenticadas para aprovar, negar, revogar e consultar operações; `payin`, `payout`, `wallet` e `sponsorship` sob serviços próprios. Os nomes exatos de rotas e schemas serão congelados no PRD da etapa correspondente após verificação do código do repositório.

**Máquina de estados conceitual de autorização:** `draft → awaiting_approval → approved → signing → submitted → finalized`; saídas `denied | expired | cancelled | failed | reconciliation_required`. `approved` não equivale a depósito. Repetição com a mesma chave retorna o objeto anterior; payload diferente sob a mesma chave é conflito.

**Máquina de estados fiduciária:** `created → awaiting_funds/awaiting_signature → processing → completed`; possíveis `on_hold | failed | refunded | cancelled | reconciliation_required`. `completed` de pay-in exige prova de USDC creditado; `completed` de payout exige confirmação bancária do provedor. Nenhum webhook isolado sobrescreve uma transação on-chain contraditória.

## 6. Compatibilidade e decisões que mudam os PRDs existentes

| Contrato existente | Preservação / mudança proposta |
|---|---|
| `PRD-MVP-Pagamentos-Solana.md` | Preservar escrow e settlement por rodada; substituir carteira devnet do processo MCP por wallet signer do titular; orçamento lógico permanece até E6, quando opcionalmente ganha backing on-chain |
| `PRD-MVP-Mini-app-Telegram.md` | Preservar `Earned` como valor liquidado; acrescentar **transferível/saldo on-chain**, **payout** e cotação separada apenas após integrar E3; registro e conta gratuita seguem sem carteira obrigatória |
| `PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md` | Janela de identidade continua pagamento separado e consentido; checkout com carteira invisível/gas sponsor é recorte posterior explícito |
| `PRD-Landing-Pre-Cadastro-Especialistas.md` | Pré-cadastro continua gratuito, sem wallet e sem promessa de pagamento ativo; provisionamento posterior à aprovação e primeiro login |
| `PRD-Melhoria-Interacao-Especialista-Agente.md` | Inspeção contextual aprovada antes de cotar/comprometer; budget não permite contornar privacy gate; dossiê separado de sessão financeira |
| `PRD-MVP-Avaliacao-de-Respostas.md` | Gate futuro de validade não é presumido implementado; a liquidação continua seguindo a política atualmente ativa e versão explícita |
| `PRD-MVP-Integracao-WhatsApp.md` | Mesmo `expert_id` e histórico entre canais; WhatsApp não cria wallet fictícia, não autoriza saque e não muda o snapshot da cotação |

## 7. Sequência de implementação

| Etapa | PRD | Entrega independente | Pré-requisito obrigatório |
|---|---|---|---|
| E0 | [01 — Fundação e contratos](01-PRD-E0-Fundacao-e-Contratos.md) | **Parcial:** M1 aceito (24/10/2026); M2.2–M2.4 documentais aceitos, M2.1/provas wallet/sponsor e aceite integral M2 pendentes; M3/M4 não iniciados. [Evidência](https://github.com/IagoPrandi/asklayer/blob/7b486324a2122579c44aecb39ecd3220cafbf960/docs/payments/architecture.md) | Documentação atual + ambientes isolados; sandbox/limites de wallet e sponsor; configuração BlindPay não é pré-requisito |
| E1 | [02 — Identidade e carteiras](02-PRD-E1-Identidade-e-Carteiras.md) | Wallet invisível por titular, aprovações de vínculo e recuperação | E0 |
| E2 | [03 — Taxas invisíveis](03-PRD-E2-Taxas-Invisiveis.md) | Fee sponsor por política, sem SOL do participante | E1 + contrato E0 |
| E3 | [04 — Entrada e saída fiduciária](04-PRD-E3-Fiat-On-Off-Ramp.md) | Configuração/credenciais/termos e homologação específica BlindPay (recebidas de E0/M2), on/off-ramp e conciliação, primeiro em sandbox; execução não iniciada | Contratos/matriz E0 + E1; E2 para experiência sem SOL |
| E4 | [05 — Aprovação por consulta](05-PRD-E4-Aprovacao-Por-Consulta.md) | Usuário autoriza assinatura da cotação específica no MCP | E1+E2; E3 opcional para dinheiro real |
| E5 | [06 — Agentes com autorização prévia](06-PRD-E5-Autorizacao-Delegada.md) | Signer delegado com escopo, revogação e limites conservadores | E4; aprovação do modelo de signer |
| E6 | [07 — Vault de orçamento](07-PRD-E6-Vault-Orcamento-Onchain.md) | Controle real on-chain do orçamento e gastar sem a wallet principal | E4; E5 útil, mas não obrigatório ao contrato |
| E7 | [08 — Piloto, auditoria e produção](08-PRD-E7-Piloto-Producao.md) | Segurança, conformidade, release controlado e operação observável | E0–E4 e componentes opcionais E5/E6 que entrarem no piloto |

**Caminho crítico para primeira consulta paga invisível:** E0 → E1 → E2 → E4 → E7; E3 junta-se ao caminho antes de exigir depósitos e saques fiduciários de usuários reais. E5/E6 são expansões **separadas**; não precisam bloquear o fluxo de aprovação por consulta. Desenvolvimento E3 pode ocorrer em paralelo a E2 depois de E1.

## 8. Requisitos não funcionais e segurança

- **NF01 — Integridade:** toda autorização vinculada ao conteúdo exato da transação/cotação; proteger contra alteração de wallet, mint, recipient, fee e deadline entre aprovação e execução.
- **NF02 — Não duplicação:** IDs estáveis por operação e provider, assinatura e submissão idempotentes, status on-chain reconciliados antes de novas transações; webhooks com assinatura validada e IDs únicos.
- **NF03 — Isolamento:** devnet/test token nunca misturado a mainnet/USDC real; negar network mismatch e evitar qualquer fallback entre ambientes.
- **NF04 — Privacidade:** banco guarda referências opacas e mínimo necessário; não expor e-mail, conta bancária, dados KYC ou wallet no MCP; carteira on-chain **não é anonimato forte**.
- **NF05 — Disponibilidade:** eventos de `on_hold`, `pending`, `unknown` e `manual_review` não viram sucesso; processos reiniciam e reconciliam sem repetição financeira cega.
- **NF06 — Operação:** logs estruturados, trilha de auditoria, métricas de falhas, alerta de sponsor sem SOL, payout não conciliado, programa alterado e autoridade comprometida.
- **NF07 — Governança:** contratos/upgrades e chaves operacionais sob segregação; auditoria independente e resposta a incidentes antes de mainnet.
- **NF08 — Finanças e conformidade:** KYC/KYB, termos, elegibilidade territorial, sanções, limites, obrigações brasileiras/internacionais e responsabilidade fiscal revisados por profissional competente antes de dinheiro real.
- **NF09 — UX acessível:** login, aprovação, depósito e saque compreensíveis sem jargão Web3; mostrar custo total e estado verdadeiro; preferir BRL para usuários brasileiros, preservando valor token e conversão no registro.
- **NF10 — Portabilidade:** usuário consegue consultar o endereço, provar titularidade e executar saída/recuperação conforme o controle efetivo da carteira; nenhum encerramento comercial pode sequestrar fundos.

## 9. Portões de aprovação (comuns a todas as etapas)

Para **cada milestone**: (a) submilestones implementados com commits e migrações; (b) testes automatizados e negativos passando em ambiente isolado; (c) evidência de integração em `docs/` ou `WORKLOG.md`, com erros/limites; (d) revisão de segurança e regressão sobre modos gratuitos; (e) **aceite explícito do responsável pelo produto**. Todos começam `[ ]`; execução de teste não marca aceite automático. Provedores externos em sandbox não provam produção. Nunca marcar fluxo bancário ou mainnet com dados artificiais.

**Critério de conclusão do sistema:** comprador sem SOL realiza login e financia wallet via parceiro; agente pede autorização, compromete apenas a consulta aprovada, especialista recebe pelo canal vigente, pagamento é liquidado antes da entrega, especialista saca para conta bancária, e casos de reembolso, recusa, falha bancária, chave revogada e restart produzem estados corretos e contabilidade conciliada, sem custódia livre da AskHuman.

## 10. Decisões pendentes e bloqueios de produção

| Tema | Direção inicial | Precisa de decisão/evidência antes de habilitar |
|---|---|---|
| Provedor de wallet | Privy, com wallet do titular | Controle de chaves, recuperação, exportação, MFA, compatibilidade Telegram/web, condições comerciais |
| Fiat | BlindPay como candidato inicial; E0 documental, configuração/homologação em E3 (D-E0-2/D-E3-1) | E3/M1–M4: ambiente/credenciais/termos, países e trilhos por sentido, Solana/mint, custódia, taxas, mínimos, KYC/KYB, titularidade, contrato e sandbox; nenhum fiat habilitado por esta transferência |
| Patrocínio de taxa | Kora ou sponsor integrado | Fee payer, signer, allowlist, rent, custos, serviço em produção, proteção contra abuso |
| Delegação | Signer com política verificada | Limites cumulativos na Solana e preservação de controle do usuário; nenhuma suposição de suporte não demonstrada |
| Vault | Novo programa Anchor auditável | Semântica de disponibilidade, resgate, retenção, upgrades e destino do reembolso |
| Escrow atual | Preservar enquanto em devnet | Auditabilidade, poderes de `authority`, política de reembolso, multisig e migração para mainnet |
| Moedas/países | Brasil/Pix como primeiro corredor piloto | Não prometer suporte mundial sem matriz de elegibilidade testada |
| Interface de agentes | MCP como único canal suportado | Não introduzir adaptadores x402/MPP: o MCP solicita consultas e o serviço financeiro existente autoriza, financia, liquida ou reembolsa |

## 11. Referências

**PRDs internos (fonte da arquitetura existente):** documentos listados no cabeçalho. **Referências externas para validação de capacidades, não aprovação de fornecedor:**

- Privy: https://docs.privy.io/security/wallet-infrastructure/policy-and-controls ; https://docs.privy.io/authentication
- BlindPay: https://blindpay.com/prompts/integrate-external-wallet-payouts ; https://blindpay.com/prompts ; https://blindpay.com/resources/more/execute-payout-quote-evm-solana-stellar
- Solana fee sponsorship / Kora: https://solana.com/docs/payments/send-payments/payment-processing/fee-abstraction
- Solana signing: https://solana.com/docs/core/transactions/signing-in-production

> A documentação de fornecedores muda; cada etapa congela versão de SDK/API, data de verificação e comportamento observado em testes. Algumas capacidades e compatibilidades permanecem **hipóteses de integração** até homologação.
