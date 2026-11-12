# PRD E7 — Auditoria, piloto financeiro e habilitação gradual de produção

> **Current checkout context (2026-11-02):** This documentation package was brought from the financial branch; its E0 implementation and evidence remain on that branch and are not integrated in this checkout. Financial development remains paused. The Telegram Mini App was subsequently archived; references below are historical and do not reactivate its scope. Historical acceptance remains limited to its recorded scope.

**Produto:** AskHuman · **Data:** 2026-10-23

**Status da execução:** Não iniciado; milestones não iniciados.

**Estado da especificação:** Proposta; aceite de implementação pendente.

**Dependências mínimas:** E0–E4 verificados; E3 obrigatório para piloto com Pix/saque; E5/E6 auditados separadamente se forem entrar no escopo do piloto.

## 1. Objetivo

Transformar provas isoladas em operação financeira controlada, sem prometer segurança, liquidez ou conformidade que ainda não foram demonstradas. Habilitar **somente o recorte auditado** em produção: rede, ativo, país, provedor, usuário, autorização e contrato permitidos. A fase gratuita pode permanecer ativa enquanto a fase financeira é homologada.

## 2. Política de liberação e bloqueios absolutos

- **G1:** revisão jurídica/regulatória escrita para países, contratos com prestadores, tipo de participante, KYC/KYB, sanções, pagamentos internacionais, impostos e LGPD; sem parecer, produção monetária bloqueada.
- **G2:** auditoria independente de programas on-chain que manejarão dinheiro real (escrow atual e vault se usado), remediação de falhas críticas/altas, upgrade authority segura e plano de incidente.
- **G3:** wallet provider e banco/parceiro aprovados comercialmente para as rotas concretas e modelo de titularidade/custódia escolhido; contrato, limites, tarifas e políticas de devolução documentados.
- **G4:** segredos segregados, MFA para operações sensíveis, signer/fee payer sob controles, alertas e reconciliação operacionais.
- **G5:** mainnet, mint USDC, programas, contas fee e RPC verificados por allowlist e hashes/IDs; proibir deploy de teste e impedir reuso de token fictício.
- **G6:** suporte operacional a estados de incerteza e reembolso; treinamento do operador em recuperação com registro e dupla verificação para ações administrativas sensíveis.

Falhar qualquer gate mantém feature flag financeira desligada. A ausência de KYC em sandbox não autoriza dispensá-lo em produção. Não colocar números de conta, documentos ou segredos em logs e evidências.

## 3. Ambientes e observabilidade

**Sandbox:** valores sintéticos e contas de teste. **Devnet/local validator:** contratos e SPL de teste. **Mainnet piloto:** USDC real, limites muito baixos aprovados, signers e programas auditados. **Produção ampliada:** apenas após relatório do piloto e autorização do usuário.

Dashboard mínimo: contas aprovadas/reprovadas, cotações expiradas, tx desconhecidas, depósitos funding confirmados, settling demorado, respostas retidas, refunds, payouts `on_hold`, divergência banco/chain, saldos sponsor, erros de assinatura, reversões, gasto por usuário/agent ID e eventos de fraude. Proteger PII e segregação de acesso.

## 4. Milestones e submilestones

### M1 — Prontidão regulatória, contratual e operacional

- [ ] **M1.1** Obter parecer e checklist jurídico para Brasil/Pix e qualquer outra jurisdição incluída, sem assumir que outsourcing retira toda obrigação da AskHuman.
- [ ] **M1.2** Contratos de provedor e regras de custódia, KYC/KYB, tarifas, limites, proteção de dados, retenção e suporte definidos.
- [ ] **M1.3** Revisar termos UX: wallet, autorização, cancelamentos, prazos, conversão, saque, tributos e disputas.
- [ ] **M1.4** Preparar runbooks de incidente financeiro, suspensão, trilha de operador, troca de chaves e comunicação.

**Critérios M1:** parecer/decisões de risco assinados; responsável operacional e canal de suporte ativo; fluxo de dinheiro e custódia contratualmente documentados; nenhum país/moeda não aprovado exposto. Evidência: checklist privado e aceite explícito.

### M2 — Auditoria de segurança e compatibilidade mainnet

- [ ] **M2.1** Auditar programas escrows em uso, signer policies, PDA, accounting, destinadores de refund e poderes de `authority`/upgrade.
- [ ] **M2.2** Testar adversarialmente o backend: replay, abuso de fee sponsor, race, webhook fraud, privilege escalation, PII e autenticador perdido.
- [ ] **M2.3** Montar multisig/timelock ou mitigação de governança e signer segregado; varredura de secrets, dependências e avaliação de fornecedor.
- [ ] **M2.4** Verificar endereços/program IDs/mainnet token mint, deploy reproducível, migrações, monitoramento e plano de pausa/roll forward.

**Critérios M2:** nenhuma falha crítica/alta aberta sem bloqueio de release; auditoria externa documentada do dinheiro real; mainnet separada de devnet; test vectors de conservação e reembolso passando. Evidência: laudo e logs sanitizados; aceite explícito.

### M3 — Piloto de valor pequeno e conciliação real

- [ ] **M3.1** Selecionar participantes consentidos e elegíveis/KYC, aplicar limites monetários explícitos por usuário, chamada e dia; default deny demais.
- [ ] **M3.2** Executar entrada bancária real em Pix e comprovar USDC correto na wallet, com FX/fees mostrados.
- [ ] **M3.3** Executar consulta paga com autorização individual E4, liquidação finalizada e resposta liberada; incluir cenário de refund de consulta real controlada.
- [ ] **M3.4** Executar payout a conta do especialista, comprovar bank `completed` independente de `settled` da consulta.
- [ ] **M3.5** Simular indisponibilidade de RPC e provedor, callback atrasado, usuário revogando sessão e operador retomando sem duplicidade.

**Critérios M3:** checklist E2E completo com recibos bancários/on-chain distintos, nenhum pagamento duplicado, reconciliação sem divergência material sem explicação; todos os custos reais conhecidos; taxa de sucesso e latência medidas, não presumidas. Evidência: relatório e aceite explícito.

### M4 — Operação contínua, direitos do titular e escala restrita

- [ ] **M4.1** Implantar alertas, limites e health-checks com responsáveis e escalonamento, inclusive sponsor sem SOL e provedor `on_hold`.
- [ ] **M4.2** Validar recuperação/exportação de wallet, revogação de signer, bloqueio preventivo e resolução de disputa/refund.
- [ ] **M4.3** Executar reconciliação diária completa de wallets, escrows, payouts e fees, com divergências reportadas e ticket de correção auditável.
- [ ] **M4.4** Produzir relatório de piloto: custos por rodada/corredor, funnel, erros, motivos de fracasso, risco residual e decisão de escalonar ou parar.

**Critérios M4:** dados verificáveis por pelo menos um ciclo de fechamento operacional completo; indicadores e incidentes tratados segundo runbook; opt-in/opt-out e cancelamento de autorizações funcionam; aprovação explícita de expansão, ou permanência em piloto.

### M5 — Go/no-go e expansão controlada

- [ ] **M5.1** Formalizar matriz de funcionalidades ativadas: `per_operation`, `delegated`, `vault`, `fiat corridor` por país/coorte/versão, com flags independentes.
- [ ] **M5.2** Conferir monitoramento do cenário de falha mais grave: depósito confirmado com resposta não entregue, payout coletado mas não creditado, signer comprometido e refund bloqueado.
- [ ] **M5.3** Revisar disclosures públicos e suporte, sem prometer rendimentos, proteção absoluta, cobertura mundial ou ausência de KYC.
- [ ] **M5.4** Aprovar por escrito lançamento, limites de valor e critério para desfazer expansão sem abandonar ordens existentes.

**Critérios M5:** release somente após go/no-go assinado; default-off para recursos não auditados; prova de que desligar novas operações mantém workers de liquidação/reembolso; relatório final vinculando risco→controle→evidência→responsável. Aceite explícito.

## 5. Critério final de sucesso

Pelo menos um comprador e especialista reais autorizados realizam o ciclo financeiro completo no corredor aprovado — dinheiro bancário → wallet → escrow → resposta liberada após settle → wallet do especialista → banco — com controle das chaves demonstrado, custos corretos, trilha independente de reembolso e falhas recuperáveis. Isso demonstra um **piloto**; expansão comercial depende de decisão posterior baseada nos indicadores e auditorias.
