# PRD E0 — Fundação financeira, fronteiras de confiança e homologação

> **Current checkout context (2026-11-02):** This documentation package was brought from the financial branch; its E0 implementation and evidence remain on that branch and are not integrated in this checkout. Financial development remains paused. The Telegram Mini App was subsequently archived; references below are historical and do not reactivate its scope. Historical acceptance remains limited to its recorded scope.

**Produto:** AskHuman · **Data:** 2026-10-23

**Status da execução:** Parcial — M1 implementado, verificado e aceito em 24/10/2026; M2.2–M2.4 aceitos no recorte documental, M2.1 e provas completas de wallet/sponsor pendentes. Configuração e homologação específica BlindPay transferidas para E3 por decisão do usuário; não bloqueiam E0. M3/M4 não iniciados.

**Estado da especificação:** Proposta para o escopo global; aceite explícito de M1 e das entregas documentais M2.2–M2.4 registrado, sem homologação integral de M2 ou aprovação de produção.

**Precedência:** complemento do PRD macro; sem alteração nos contratos de produção ou nos milestones já concluídos do MVP.

## 1. Objetivo e resultado

Estabelecer evidência técnica e contratual suficiente para escolher wallet provider, on/off-ramp e sponsor, definindo **quem controla as chaves, a carteira e cada fluxo de fundos**. E0 não movimenta recursos reais, não habilita mainnet e não implementa checkout público. O resultado deve ser um contrato técnico testável que E1–E7 possam implementar sem ambiguidade.

## 2. Escopo e limites

**Incluído:** inventário de código e estados atuais, matriz de custódia, contratos OpenAPI/TS propostos, modelo de idempotência, eventos financeiros, compatibilidade com o MCP e PRDs vigentes, matriz documental de provedores e provas técnicas de wallet/sponsor em sandbox. **Excluído:** wallets de usuários reais, pagamentos de verdade, novo programa on-chain e promessas de capacidade de provedores sem teste. Configuração/credenciais/termos e homologação específica BlindPay pertencem a [E3](04-PRD-E3-Fiat-On-Off-Ramp.md); E0 conserva seus contratos, avaliação documental e riscos como hipóteses não homologadas.

## 3. Requisitos técnicos

- **RF01:** inventariar `src/payments/*`, `src/services/call-service.ts`, `src/mcp/*`, `src/identity-windows/*`, `src/preferences/*` e interfaces de Telegram/Mini App, sem deduzir implementação de PRD apenas pelo texto.
- **RF02:** registrar por evento a titularidade econômica, o controlador da chave, a entidade contratualmente custodiante (se houver) e o direito de reembolso.
- **RF03:** construir contratos `WalletProvider`, `FiatRailProvider`, `FeeSponsor`, `PaymentAuthorizer`, `ChainEscrow` com operações idempotentes e erros tipados; não acoplar serviços ao SDK BlindPay/Privy.
- **RF04:** isolar `devnet`/`mainnet` com mints, genesis hashes, programa, endpoint e credenciais específicos; falhar na inicialização ao detectar mistura.
- **RF05:** ligar `request_id`, `quote_digest`, `call_id/round`, `wallet_owner_id` e IDs de terceiros sem divulgar conta, e-mail ou documento na saída MCP.
- **RF06:** registrar decisão de quem patrocina `fee/rent`, quem paga spread/comissão e qual saldo representa `Earned` vs. disponível vs. em trânsito.

## 4. Artefatos de implementação

`docs/payments/architecture.md`, `docs/payments/trust-matrix.md`, `docs/payments/provider-capabilities.md`, `docs/payments/state-machines.md`, `src/financial/contracts/*` (adaptadores iniciais/fakes), migrações propostas e testes de invariantes. Os nomes são sugestões; verificar convenções reais no repositório antes de criar arquivos.

## 5. Milestones e submilestones

### M1 — Baseline, dependências e contratos de compatibilidade

**Entrega em 24/10/2026, aceita na mesma data:** [inventário e precedência](https://github.com/IagoPrandi/asklayer/blob/7b486324a2122579c44aecb39ecd3220cafbf960/docs/payments/architecture.md), contratos TS `financial.v1` em [src/financial/contracts](https://github.com/IagoPrandi/asklayer/blob/7b486324a2122579c44aecb39ecd3220cafbf960/src/financial/contracts/schema.ts), cinco interfaces independentes de SDK e [testes de contrato](https://github.com/IagoPrandi/asklayer/blob/7b486324a2122579c44aecb39ecd3220cafbf960/test/financial-contracts.test.ts). Os dez tipos de operação têm vetores positivos e negativos; o harness offline cobre concorrência/replay, timeout, digest, rede, ativo, moeda, expiração e payload/recibo rejeitados. A configuração gratuita existente permanece independente de wallet. Evidência e resultados finais: WORKLOG, entrada “E0 M1 — baseline and offline financial contracts”.

**Precisão de escopo (24/10/2026):** previsto: contratos e adaptadores iniciais/fakes, com exemplos válidos/inválidos e revisão dos canais. Realizado: contratos TS estritos e harness exclusivamente offline, sem novas rotas OpenAPI, importação no runtime, SDK ou migração. TS é o contrato versionado permitido por RF03/§2; rotas autenticadas e adaptadores reais pertencem às etapas seguintes. Claims persistentes e falhas após restart permanecem em M3. A saída MCP atual contém endereços em resumos pagos; a nova projeção restrita é proposta isolada, sem alterar silenciosamente os schemas vigentes. Motivo: preservar compatibilidade e não antecipar E1–E4. Nenhum critério de homologação/aceite é dispensado; detalhes e divergências estão no inventário e no WORKLOG.

- [x] **M1.1** Inventariar modelos, fluxos, estados e rotas existentes, destacando os efetivamente implementados, os adiados e as divergências entre PRDs. *Entregue: inventário em architecture.md; revisão de fontes e 25 pares de migrações; aceito em 24/10/2026.*
- [x] **M1.2** Definir contratos de `payin`, `payout`, `authorize`, `escrow`, `settle`, `refund` e `reconcile` com exemplos de payload válido/inválido. *Entregue: financial.v1, cinco interfaces, dez operações e vetores executáveis; aceito em 24/10/2026.*
- [x] **M1.3** Redigir uma tabela de precedência explícita: nenhuma API gratuita exige wallet; resposta paga segue gating; nome/contato não entram nos registros financeiros. *Entregue: tabela de compatibilidade e projeção financeira restrita; schemas legados preservados; aceito em 24/10/2026.*
- [x] **M1.4** Criar testes de contrato offline que exercitem timeouts, idempotência, moeda/rede inesperadas e payload rejeitado. *Verificado: 46 testes novos; 12 mutações de invariantes rejeitadas; regressões locais e limite sintético no WORKLOG; aceito em 24/10/2026.*

**Critérios de aprovação de M1:** contratos versionados; pelo menos um teste positivo e um negativo por fronteira; `PAYMENTS_ENABLED=false` preserva exatamente o fluxo gratuito; revisão documentada de compatibilidade MCP, Telegram, WhatsApp e Mini App. Evidência: documento de inventário, execução dos testes e diff dos schemas. Aceite do usuário obrigatório.

**M1 aprovado em 24/10/2026:** o usuário determinou “marque os checkbox e publique numa nova branch”, após a entrega e os limites registrados. Aceite cobre M1.1–M1.4, contratos/harness offline e compatibilidade local; testes locais não homologam transportes/provedores reais. Referência: WORKLOG, “Accept E0 M1 and documentary M2 items; prepare a new publication branch”.

**Correção de verificação (24/10/2026):** a regressão WhatsApp de M6 falhou inicialmente por esperar finalização sem avançar o backoff de 100 ms. O fixture passou a injetar relógio e avançá-lo explicitamente, preservando a regra de retenção e o código financeiro existente; 20 testes WhatsApp passaram na reexecução. Não se altera o aceite histórico nem se declara transporte real homologado. Evidência: test/whatsapp-consultations.integration.test.ts e WORKLOG de M1.

### M2 — Custódia e matriz de provedores

**Pausa de execução em 24/10/2026:** previsto: prosseguir com M2.1, provas wallet/sponsor e decisão/aceite integral antes de avançar. Realizado: implementação financeira interrompida por solicitação explícita do usuário, mantendo a entrega parcial e os aceites documentais anteriores. Motivo: avaliar primeiro a mecânica agente–especialista. Não houve mudança de requisito, homologação adicional ou dispensa de critérios; retomar somente após nova orientação. E0/M3–M4 e demais etapas não avançam por esta avaliação. Evidência: mensagem do usuário e WORKLOG, “Pause payment implementation and assess agent–specialist interaction”. Nenhuma flag, serviço ou obrigação financeira existente foi alterada.

**Entrega parcial em 24/10/2026:** [matriz de provedores, referências, traces e experimentos](https://github.com/IagoPrandi/asklayer/blob/7b486324a2122579c44aecb39ecd3220cafbf960/docs/payments/provider-capabilities.md) e [titularidade, custódia, custos e responsabilidades](https://github.com/IagoPrandi/asklayer/blob/7b486324a2122579c44aecb39ecd3220cafbf960/docs/payments/trust-matrix.md). M2.1–M2.3 têm pesquisa técnica em fontes oficiais. Privy: provisionamento/leitura de usuário e wallet sintéticos, quorum com único titular e nenhuma chave/signers adicionais, assinatura/exportação pelo servidor recusadas com 401. BlindPay: instância development confirmada e sessão de termos preparada. M2.4 tem proposta por país/tipo de cliente e lacunas legais/comerciais explícitas. Essas observações parciais não homologam fluxos completos.

**Registro anterior de M2 (24/10/2026, antes de D-E0-2):** previsto: observar ao menos um fluxo sandbox por provedor escolhido. Realizado: documentação, controle sintético Privy e preflight BlindPay autenticados após configuração das credenciais pelo usuário. Pendências: autenticação/recuperação/exportação autorizada pelo titular, políticas/revogação, Pix/payout/reembolso/webhooks e sponsor. A API BlindPay exige aceite de termos hospedados por uma pessoa; link de teste preparado e `tos_id` solicitado ao usuário, sem inventar aceite via API. Não houve transação financeira, mudança de wallets existentes, contratação ou instalação MCP; REST atende aos probes e MCP não substitui o aceite humano. Impacto: M2 não concluído, provedores candidatos e E0 não libera E1/mainnet. Evidência: matriz e WORKLOG, entrada “E0 M2 — provider and custody matrix, sandbox pending”. Mantidos os critérios originais e necessidade de aceite.

**D-E0-1 — Proposta, não aprovada:** avaliar Privy com owner do usuário, BlindPay com wallet externa e fee payer próprio em devnet; Kora é alternativa explícita, sem fallback automático. Servidor não ganha exportação unilateral por quorum; USDB de sandbox não é USDC; quote vencida não prova revogação de delegação Solana. Há divergência entre guias BlindPay sobre reutilização de allowance, registrada para resolução na homologação. Escolha final depende dos testes e condições contratuais.

**D-E0-2 — Escopo decidido pelo usuário em 24/10/2026:** “deixe a parte de configuração do blindpay para o prd relativo a implementação dele”. Previsto originalmente em M2.2/critérios M2: validar BlindPay com ao menos um fluxo sandbox observado em E0. Realizado/replanejado: E0 mantém matriz documental, contratos neutros e evidências históricas; configuração de conta/API/MCP opcional, consentimento hospedado/tos_id e homologação dos fluxos específicos ficam em E3/M1–M4. E3/M1.1 e M1.3 recebem configuração/termos; M2 recebe cliente, wallet e pay-in; M3/M4 recebem payout, reembolso, webhooks e conciliação. Motivo: executar a configuração junto do adaptador fiat, sem bloquear a fundação por onboarding de fornecedor. Impacto: o gate E0/M2 deixa de exigir fluxo BlindPay/tos_id, preserva as provas de wallet/sponsor e o aceite próprio; os gates fiat permanecem obrigatórios em E3 antes de habilitar o corredor. Nenhum milestone foi aceito ou fornecedor homologado nesta decisão. Evidência: mensagem do usuário, notas de E3 e WORKLOG, “Defer BlindPay configuration and homologation to E3”. As notas anteriores de sessão/preflight acima e abaixo são históricas e não constituem solicitação atual de configuração em E0.

- [ ] **M2.1** Validar tecnicamente modalidades Privy: owner do usuário vs. autorização do servidor, recovery, exportação, delegação, políticas Solana e custo. *Parcial: fontes oficiais + controle sintético observado; recuperação, operação do titular, políticas e contrato/custos pendentes.*
- [x] **M2.2** Avaliar documentalmente BlindPay/alternativa, contratos e riscos de Pix in/out, Solana USDC/USDB, carteira externa, KYC, titularidade, webhooks, expiração e reembolso. *Matriz documental aceita em 24/10/2026. Configuração e homologação específica transferidas para E3/M1–M4 por D-E0-2; evidências prévias preservadas, sem exigir tos_id em E0.*
- [x] **M2.3** Comparar sponsor integrado, fee payer próprio e Kora: signer, allowlist, rent, taxa, sobrecarga operacional e observabilidade. *Comparação documental aceita em 24/10/2026; nenhum sponsor provisionado/testado; prova sandbox e decisão final pendentes.*
- [x] **M2.4** Registrar responsabilidades legais e operacionais propostas por país/tipo de cliente e condições comerciais não resolvidas, sem concluir enquadramento jurídico por suposição. *Proposta documental aceita em 24/10/2026; revisão profissional e condições contratuais não resolvidas, sem alegação de conformidade.*

**Critérios de aprovação de M2 (recorte atual, D-E0-2):** matriz com `confirmado por documentação`, `confirmado em sandbox`, `dependente de contrato` e `não suportado`; pelo menos um fluxo sandbox observado para cada provedor de wallet/sponsor escolhido; avaliação fiat documental, com hipótese e responsável E3 explícitos, sem exigir configuração ou fluxo BlindPay em E0; escolha justificada com alternativa explícita; nenhuma alegação de conformidade não verificada. Evidência: traces sanitizados de wallet/sponsor, referências e registro de decisão. Homologação BlindPay será verificada pelos critérios E3/M1–M4, sem dispensa dos testes. Aceite do usuário obrigatório.

**Aceite parcial de M2 em 24/10/2026:** a instrução “marque os checkbox e publique numa nova branch” confirma as entregas documentais M2.2–M2.4. M2.1 permanece aberto, assim como provas completas wallet/sponsor, escolha final e aprovação integral de M2 após esses resultados. A comparação/documentação aceita não homologa fornecedor, compliance ou assinatura financeira. Configuração/homologação BlindPay são pendências de E3, não bloqueios de E0/M2. Referência: WORKLOG da aceitação/publicação. Alternativa técnica permanece proposta explícita sujeita a nova validação, nunca fallback que oculta erro.

**Verificação complementar de M2.2 (24/10/2026):** o usuário encontrou falha de autenticação no aceite hospedado. A sessão anterior havia expirado às 01:30:03 (America/Sao_Paulo); consulta autenticada da instância retornou 200/development, preservando a chave existente. Nova sessão de termos criada (200), válida até 10:06:41 na mesma data/fuso. Previsto: aceite humano antes do cliente fictício; realizado: sessão renovada, sem presumir aceite nem homologação. Evidência: trace B03 em provider-capabilities.md e WORKLOG, “E0 M2 — refresh expired BlindPay consent session”. Pendência histórica de tos_id: acompanhamento encerrado em E0 por D-E0-2; retomar configuração/consentimento em E3/M1.3.

### M3 — Estados, dados e reconciliação simulada

- [ ] **M3.1** Especificar ledger apend-only/eventos e chaves únicas de requisição e webhook; normalizar dinheiro em inteiros menores da moeda/token.
- [ ] **M3.2** Implementar fakes determinísticos de provider/solana com falhas injetáveis e máquinas de estado versionadas.
- [ ] **M3.3** Cobrir webhook fora de ordem/duplicado, depósito de blockchain confirmado com callback perdido, `refund` parcial, timeout de KYC e cotação expirada.
- [ ] **M3.4** Testar migração aditiva e rollback sem apagar evidência financeira nem saltar estados terminais.

**Critérios de aprovação de M3:** nenhum replay gera segundo lançamento; estado `unknown` nunca vira `completed` automaticamente; reconciliação restaura divergências sem transação financeira nova; migração reversível para serviços sem o novo módulo. Evidência: testes e snapshots SQL antes/depois. Aceite do usuário obrigatório.

### M4 — Segurança e gate de avanço

- [ ] **M4.1** Threat model cobrindo signers, wallets, provider callbacks, redirects financeiros, RPC, PII e operadores internos.
- [ ] **M4.2** Definir segredos, RBAC, least privilege, rotação, revoke, limites e feature flags (wallet, fiat, delegate, vault, mainnet).
- [ ] **M4.3** Montar plano de incidentes e conciliação manual com trilha de operador sem poder irrestrito de movimentar dinheiro.
- [ ] **M4.4** Publicar checklist de prontidão E1–E7 com owner por risco e responsável por aceitar cada etapa.

**Critérios de aprovação de M4:** não há caminho de assinatura sem identificação do controle da chave; flags mainnet desligadas; lista de riscos priorizada e aceita; PRDs de execução não dependem de comportamento de fornecedor não verificado. Evidência: plano de segurança + sign-off. Aceite do usuário obrigatório.

## 6. Critério de sucesso e pendências

E0 termina com uma arquitetura executável, provas sandbox dos provedores de wallet/sponsor e avaliação documental fiat, **sem pagamentos reais**. Configuração e homologação específicas BlindPay são entregas de E3, conforme D-E0-2; a sua ausência não bloqueia E0 e não autoriza habilitar fiat. Pendências: contrato comercial, análise regulatória, limites de custos e suporte regional, tratados como bloqueios de E7 e não como permissões implícitas.
