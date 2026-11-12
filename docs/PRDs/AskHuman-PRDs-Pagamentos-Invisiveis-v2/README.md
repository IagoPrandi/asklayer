# AskHuman — Pacote de PRDs: pagamentos invisíveis com Solana

> **Current checkout context (2026-11-02):** This documentation package was brought from the financial branch; its E0 implementation and evidence remain on that branch and are not integrated in this checkout. Financial development remains paused. The Telegram Mini App was subsequently archived; references below are historical and do not reactivate its scope. Historical acceptance remains limited to its recorded scope.

**Data-base:** 2026-10-24 · **Status da execução:** Parcial — E0/M1 e entregas documentais M2.2–M2.4 aceitos; M2.1/provas wallet/sponsor e aceite integral M2 pendentes; configuração/homologação BlindPay atribuídas a E3; demais milestones/etapas não iniciados.

**Estado da especificação:** Proposta, **sem aceite de implementação**.

Este pacote complementa os PRDs atuais, sem reabrir milestones concluídos. As etapas são evoluções futuras da arquitetura da AskHuman, da prova financeira em devnet para uma experiência bancária convencional e pagamentos autônomos por agentes.

## Documentos

| Ordem | Documento | Resultado esperado |
|---|---|---|
| 00 | [PRD macro — arquitetura e roadmap](00-PRD-MACRO-Pagamentos-Invisiveis.md) | Objetivos, arquitetura, modelo de dados, precedência, riscos e roteiro |
| 01 | [E0 — Fundação e contratos](01-PRD-E0-Fundacao-e-Contratos.md) | Contratos financeiros, custódia, provas wallet/sponsor e avaliação documental fiat |
| 02 | [E1 — Identidade e carteiras](02-PRD-E1-Identidade-e-Carteiras.md) | Carteiras invisíveis vinculadas a usuários autenticados |
| 03 | [E2 — Taxas invisíveis](03-PRD-E2-Taxas-Invisiveis.md) | Pagamentos sem SOL na carteira do participante |
| 04 | [E3 — On/off-ramp fiat](04-PRD-E3-Fiat-On-Off-Ramp.md) | Configuração/homologação BlindPay, termos, Pix e conversão fiat↔USDC, saques e conciliação |
| 05 | [E4 — Aprovação por consulta](05-PRD-E4-Aprovacao-Por-Consulta.md) | Agente propõe e usuário aprova pagamento individual |
| 06 | [E5 — Autorização delegada](06-PRD-E5-Autorizacao-Delegada.md) | Agente executa despesas previamente autorizadas com restrições |
| 07 | [E6 — Vault on-chain](07-PRD-E6-Vault-Orcamento-Onchain.md) | Cofre pré-financiado com limite imposto pelo programa |
| 08 | [E7 — Piloto e produção](08-PRD-E7-Piloto-Producao.md) | Segurança, conformidade, operação em pequena escala e liberação |

## Dependências

```text
E0 → E1 → E2 ─────────┐
          └→ E3       ├→ E4 → E5 (autonomia por delegado)
                      │      └→ E6 (autonomia com vault)
                      └─────────→ E7 (piloto: E3+E4; E5/E6 só se usados)
```

**Caminho mínimo para consultar sem wallet visível:** E0, E1, E2, E4 e E7. **Caminho mínimo com Pix e saque bancário:** acrescenta E3. **Autonomia sem aprovação por rodada:** E5, preferencialmente com E6 quando o requisito for limite real e verificável na Solana.

## Como executar e aprovar

1. Começar pelo PRD macro e E0. Validar hipóteses de fornecedores, controle de chaves, reembolso e exigências regulatórias antes de alterar contratos.
2. Em cada PRD, implementar submilestones; registrar evidência reproduzível de teste, logs sanitizados, migrações e problemas conhecidos.
3. Marcar checkboxes **somente** após execução, verificação e **confirmação explícita do responsável pelo produto**; não reutilizar aceite anterior do MVP.
4. Integrar apenas componentes explicitamente habilitados por feature flag; não permitir mainnet nem dinheiro real com gates pendentes.

**Decisão de escopo (24/10/2026, D-E0-2/D-E3-1):** configuração e homologação específica BlindPay ficam em E3/M1–M4; E0 mantém seus contratos, avaliação documental e riscos fiat. Nenhum tos_id/configuração BlindPay é exigido para concluir E0. Testes e aceite de fiat continuam obrigatórios em E3, sem novo aceite de milestone nesta transferência.

**Decisão de escopo (2026-10-23):** MCP é a única interface de interação dos agentes com o AskHuman. x402/MPP foi removido do roadmap por não acrescentar capacidade necessária à arquitetura de autorização financeira, escrow e liquidação já prevista. O PRD anterior de interoperabilidade não integra este pacote revisado.

## Observações

- Privy, BlindPay e Kora aparecem como **candidatos técnicos**, não prestadores contratados ou capacidades integralmente homologadas.
- A primeira fase do produto com especialistas respondendo gratuitamente continua independente do subsistema financeiro.
- O escrow existente não é considerado auditado para dinheiro real e não aceita automaticamente financiamento a partir de um vault PDA sem modificação testada.
- A separação entre `settled_on_chain` e `paid_to_bank` é intencional; o saque é uma operação diferente da remuneração da consulta.
