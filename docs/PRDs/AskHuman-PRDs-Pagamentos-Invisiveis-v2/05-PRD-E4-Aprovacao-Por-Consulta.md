# PRD E4 — Aprovação individual de cada consulta pelo usuário

> **Current checkout context (2026-11-02):** This documentation package was brought from the financial branch; its E0 implementation and evidence remain on that branch and are not integrated in this checkout. Financial development remains paused. The Telegram Mini App was subsequently archived; references below are historical and do not reactivate its scope. Historical acceptance remains limited to its recorded scope.

**Produto:** AskHuman · **Data:** 2026-10-23

**Status da execução:** Não iniciado; milestones não iniciados.

**Estado da especificação:** Proposta; aceite de implementação pendente.

**Dependências:** E1 e E2, mais contratos E0; E3 somente quando houver funding/saque bancário real. **Alvo:** primeiro fluxo pago independente da carteira local do MCP.

## 1. Objetivo

Permitir ao agente solicitar contratação de um especialista **sem deter chave ou saldo de livre gasto**. O usuário aprova cada operação financeira em interface autenticada. A carteira invisível assina apenas a transação correspondente ao preço e destinatários aceitos. O domínio de consultas mantém todas as garantias anteriores.

## 2. Fluxo

```text
Agente → ask_expert → privacidade aprovada → orçamento/cotação imutável
                                                │
                                                ▼
                                autorização awaiting_approval
                                                │
                          MCP: approval_required + URL opaca/expiração
                                                │
                       Usuário abre web, faz login e revisa exatamente
                       valor, taxa, expert/alias, objetivo, prazo, moeda
                                                │
                                 approve / deny autenticados
                                                │
                                      wallet assina TX
                                                │
                                RPC → escrow funding finalized
                                                │
                                 backend envia consulta
```

O MCP não deve receber tokens de autorização de carteira. O link opaco somente identifica uma intenção; **não é aprovação** nem bearer token capaz de assinar. A aprovação exige sessão financeira do proprietário e CSRF/origin corretos; para valor elevado exigir step-up MFA, conforme política. Uma rodada paga sempre exige nova aprovação no modo `per_operation`, inclusive follow-up; reenviar a mesma tentativa nunca pede segundo pagamento.

## 3. Requisitos e contrato

- **RF01:** `approval_request` com `id`, `buyer_principal`, `session_id`, `request_id`, `quote_digest`, `call_id`, `round`, `network`, `mint`, `fund`, `fee`, `max_total`, `expert_wallet`, `escrow_pda`, `expires_at`, `status`; snapshot sob lock da cotação.
- **RF02:** `GET /finance/approvals/:opaqueId` expõe somente ao proprietário autenticado; `POST .../approve|deny` usa CSRF+idempotência e valida versão do digest. Nomes são ilustrativos, fechar rota no contrato de implementação.
- **RF03:** interface calcula preço legível a partir de inteiros; taxa de rede patrocinada e taxa AskHuman apresentadas separadamente; mostrar ativo/rede sem impor jargão.
- **RF04:** assinatura somente da transação **montada e conferida**: mesma carteira, `call_id/round`, escrow, mint, fund, fee, beneficiário, deadline e bloco válido. Alteração após quote → reprovação e reautorização.
- **RF05:** estados `awaiting_approval`, `approved`, `signing`, `submitted`, `deposit_reconciliation_required`, `funded`, `denied`, `expired`, `failed`; `approved` não libera pergunta.
- **RF06:** `requestId` estável entre MCP e serviço; retries retornam resultado original; recusa/liberação do slot não dispara depósito.
- **RF07:** sessão orçamentária atual persiste; reserva de gasto antes de criar quote e rollback conservador após expiração/refund comprovado. Não liberar reserva apenas porque HTTP falhou.
- **RF08:** consentimento da operação é distinto de autorização de acesso a conta, autorização de saque e janela de identidade paga.
- **RF09:** API paga HTTP/MCP pode ser suportada se o fluxo de assinatura e autenticação estiver disponível; não abrir o backend privado para a internet sem gateway próprio.

## 4. Milestones e submilestones

### M1 — Quote íntegra e objeto de aprovação

- [ ] **M1.1** Reusar serviço de cotação/lock existente, criando hash canônico para todos os termos financeiros e identidade financeira do comprador.
- [ ] **M1.2** Adicionar `approval_requests` e `approval_events` com identidade, consentimento, expiração, idempotência e vínculo `call_id/round`.
- [ ] **M1.3** Atualizar MCP com `approval_required` para sessão sem signer, preservando cliente stdio legado em ambiente de teste.
- [ ] **M1.4** Testar preço que muda, wallet alterada, charge preference trocada e concorrência de duas cotações.

**Critérios M1:** `quote_digest` muda para qualquer mudança material; sem aceitar aprovação para rodada diferente; reserva persiste só até resolução segura; resposta MCP não revela token de assinatura, telefone ou e-mail. Evidência: contrato e testes; aceite explícito.

### M2 — Aprovação web autenticada

- [ ] **M2.1** Criar página web financeira responsiva, acessível com valor total, breakdown, deadline e identificação não sensível do especialista.
- [ ] **M2.2** Implementar login, vínculo ao comprador, anti-CSRF, proteção contra enumeração e rate limit.
- [ ] **M2.3** Implementar confirmação explícita, negação, expiração e aviso ao agente, sem efeito financeiro até tx finalizada.
- [ ] **M2.4** Testar URL encaminhada a terceiro, sessão de outro usuário, CSRF, replay, duplo clique e token de login vencido.

**Critérios M2:** terceiro com URL não consegue aprovar; resposta `denied/expired` é terminal sem gasto; usuário entende montante, prazo e método; aceitação registrada com ator e política. Evidência: E2E e testes de segurança; aceite explícito.

### M3 — Assinatura da wallet e financiamento do escrow

- [ ] **M3.1** Construir TX `open_call` com provedor de carteira E1 e patrocinador E2, simulando antes de assinar.
- [ ] **M3.2** Vincular assinatura de wallet à autorização recém-confirmada e consumir aprovação uma única vez.
- [ ] **M3.3** Persistir intenção/assinatura antes do envio on-chain; verificar escrow e `finalized` antes de liberar trabalho (sem retroceder segurança de `confirmed`/`finalized` por API).
- [ ] **M3.4** Reconciliar blockhash vencido, TX broadcast sem HTTP, wallet indisponível e depósito enviado após cancelamento do front.

**Critérios M3:** fundos vão exclusivamente ao escrow pretendido; nenhuma chamada enviada antes do depósito válido; um approve gera no máximo um depósito por rodada; recuperação após restart não duplica pagamento; reembolso segue contrato vigente. Evidência: devnet/validator com TXs e testes; aceite explícito.

### M4 — Follow-up, orçamento, operação e regressão

- [ ] **M4.1** Novo follow-up pago gera nova aprovação, sem debitar outra rodada por retry; resposta gratuita segue sem aprovação.
- [ ] **M4.2** Mostrar ao agente estados `awaiting_approval`, `awaiting_deposit`, `funded`, `settling`, `settled/refunded`, sem consumir respostas ainda retidas.
- [ ] **M4.3** Preservar `end_session`, `stop_responses`, prazo e retorno após interrupção sem estorno prematuro.
- [ ] **M4.4** Testar mudança de especialista, reembolso, múltiplos canais e gate de privacidade/validação em execução real.

**Critérios M4:** ciclo consulta/follow-up/reembolso demonstrado com carteira invisível e autorização individual; gasto total não ultrapassa sessões; nenhum flow gratuito movimenta dinheiro; relatório com latência e falhas. Evidência: gravação de teste e autorização do usuário.

## 5. Fora de escopo

Assinatura delegada sem confirmação individual, orçamento pré-financiado e cobrança recorrente por autorização prévia ficam em E5/E6. Pix sem carteira visível é tratado por E1/E3. Protocolos x402/MPP permanecem fora do escopo do produto, já que o MCP é a interface única dos agentes. Nenhum desses recursos é requisito para E4.
