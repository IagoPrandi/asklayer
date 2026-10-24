# PRD geral de implementação — AskHuman

**Última revisão:** 2026-10-24 (America/Sao_Paulo).
**Versão:** 0.12 · **Status da execução:** Parcial — evolução de pagamentos pausada pelo usuário; E0/M1 e entregas documentais M2.2–M2.4 aceitos, M2 parcial e configuração/homologação BlindPay atribuídas a E3.

**Situação documental:** inventário atualizado; adequação estrutural do novo pacote pendente.

**Escopo:** nove PRDs de primeiro nível: oito independentes e o macro de pagamentos invisíveis. As etapas E0–E7 são organizadas exclusivamente pelo macro e não possuem entradas próprias neste consolidado. O README do pacote é navegação.

## Objetivo e uso

Permitir identificar o objetivo de cada PRD, o que já foi implementado, o status técnico, o aceite do usuário e o que falta para concluir. Consultar este documento antes de criar um PRD ou trabalhar em uma entrega existente; abrir também o PRD específico e suas evidências.

As informações abaixo consolidam os PRDs, os guias de implementação, o código correspondente e o [WORKLOG](../../WORKLOG.md). Evidências de execução e publicação são registros históricos, não testes ou consultas ao ambiente realizados nesta revisão. Publicação na branch, publicação em produção, conclusão técnica e aceite são estados distintos.

## Status e critérios

O campo **Status** (ou **Status da execução**) descreve a execução do escopo definido pelo PRD. Estado da especificação (`Rascunho`, `Proposta`, `Em revisão`, `Aprovada`), versão e aprovação documental são campos separados e não indicam avanço da execução. O histórico de alterações deste consolidado fica exclusivamente no [WORKLOG](../../WORKLOG.md); aqui consta apenas a versão atual.

| Status da execução | Significado |
| --- | --- |
| Não iniciado | Existe especificação, sem implementação do escopo registrada. |
| Em execução | Há trabalho em andamento registrado; indicar a etapa/milestone atual e sua evidência. |
| Parcial | Existem entregas, mas faltam funcionalidades ou verificações obrigatórias do escopo. |
| Implementado | O escopo indicado tem implementação e verificação registradas. O aceite ainda deve ser consultado separadamente. |
| Bloqueado | A próxima entrega não pode avançar sem uma dependência identificada. Registrar qual, preservando as entregas existentes. |

`Arquivado` descreve o estado documental: registrar separadamente o motivo e o sucessor, preservando o último status de execução. Uma especificação aprovada pode ter execução não iniciada; uma entrega implementada pode aguardar aceite. Conclusão integral exige cumprir o escopo e registrar verificações e aceite explícito, sem confundir publicação com execução.

O status sempre se aplica ao escopo descrito. Um protótipo não conclui o runtime; testes sintéticos não concluem validações reais; feedback do agente não implementa o pipeline de avaliação. Não calcular conclusão pela quantidade de checkboxes: itens têm pesos e limites diferentes. Ausência de checkbox marcado não prova ausência de código.

Somente confirmação explícita do usuário permite marcar milestones. Esta consolidação preserva todos os aceites e checkboxes existentes, sem conceder novos aceites, habilitações ou autorizações de publicação/transação.

## Visão geral dos PRDs

| ID e PRD | Objetivo | O que foi implementado | Status da execução | Aceite e principal pendência |
| --- | --- | --- | --- | --- |
| PRD-01 — [MVP Telegram](PRD-MVP-Hackathon-Telegram.md) | Provar consulta e follow-up entre agente MCP e especialista humano. | Backend/PostgreSQL, MCP, webhook, Reply com atribuição, follow-up e cadastro privado pelo chat. | **Parcial** — núcleo funcional implementado; demonstração/aceite completo pendentes. | M1 e M3 marcados; M2/M4 parciais; M5 aberto. Claude Desktop e demonstração simultânea adiados. |
| PRD-02 — [Pagamentos Solana](PRD-MVP-Pagamentos-Solana.md) | Provar depósito, retenção, liquidação e reembolso por rodada na devnet. | Escrow Anchor, integração backend/MCP, carteira, recibos, follow-ups pagos, orçamentos persistentes e launcher de teste real. | **Implementado no escopo base M1–M8**; extensões têm estados próprios. | M1–M8 marcados. Orçamentos/interrupção e launcher aguardam aceite complementar; M9 opcional não implementado. |
| PRD-03 — [Privacidade e cobrança](PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md) | Dar ao especialista controle de identidade e de resposta paga/gratuita. | Alias, projeção redigida, janela paga de identidade, checkout, preferências globais/por chamada e rodadas mistas. | **Implementado** — M1–M6. | M1–M6 marcados; conclusão aceita registrada em 2026-10-06. Não representa habilitação de mainnet. |
| PRD-04 — [Mini App Telegram](PRD-MVP-Mini-app-Telegram.md) | Oferecer cadastro, ganhos, histórico e configurações em interface do especialista. | Contrato M1, catálogo, tokens, assets e protótipo navegável de 14 telas. | **Parcial** — design/protótipo; runtime M2–M5 não iniciado. | M1 aprovado em 2026-10-06. Faltam autenticação, APIs, cadastro, painel, integração e homologação. |
| PRD-05 — [Avaliação de respostas](PRD-MVP-Avaliacao-de-Respostas.md) | Validar aderência, medir qualidade/originalidade e simular bônus antes da entrega. | Especificação; nenhum componente deste pipeline registrado como implementado. | **Não iniciado**. | Proposta aprovada em conversa; M1–M7 abertos. Bônus real M7 bloqueado pelos pré-requisitos do PRD. |
| PRD-06 — [Landing de pré-cadastro](PRD-Landing-Pre-Cadastro-Especialistas.md) | Capturar inscrições privadas para avaliação antes da admissão de especialistas. | Landing EN/PT, formulário, captura idempotente, consentimento, revisão, retenção, métricas e hosting Vercel/Neon. | **Implementado**, com publicação registrada; aceite formal e limites de verificação pendentes. | M1–M5 continuam desmarcados. Guia operacional registra publicação posterior ao cabeçalho antigo do PRD. |
| PRD-07 — [Interação especialista–agente](PRD-Melhoria-Interacao-Especialista-Agente.md) | Melhorar perguntas, privacidade, seleção profissional, investigações e feedback. | M1–M4: perguntas estruturadas, inspeção contextual nativa, perfis autorizados, dossiê, relatório e feedback com recibo. MTEST executado com limites. | **Parcial** — núcleo M1–M4 implementado; validação/aceite e documentos P2 pendentes. | M1–M3 confirmados. M4/MTEST aguardam confirmação; revisão humana e pacote de vídeo têm pendências. |
| PRD-08 — [Integração WhatsApp](PRD-MVP-Integracao-WhatsApp.md) | Permitir participação sem Telegram, preservando privacidade, autoria e finanças. | Sessão e transporte Baileys, identidades, cadastro/consentimento/convites, consultas gratuitas/pagas locais e controles operacionais. | **Parcial** — M0/M2 concluídos; demais milestones com pendências reais. | M3 e implementação M4/M6 aceitas; preparação M5 aceita. Faltam vínculo real M1, convites M3, ciclos reais M4/M6 e piloto M5. |
| PRD-09 — [Macro: pagamentos invisíveis](AskHuman-PRDs-Pagamentos-Invisiveis-v2/00-PRD-MACRO-Pagamentos-Invisiveis.md) | Preparar carteiras, taxas, fiat e autorização financeira sem custódia livre pela AskHuman. | E0/M1: baseline, contratos TS versionados, cinco interfaces e testes offline/locais; E0/M2: matriz de custódia/provedores e prova parcial Privy; fiat documental. | **Parcial** — M1 aceito; M2 com provas wallet/sponsor pendentes; E0/M3–M4 e E1–E7 não iniciados. | Aceitos M1.1–M1.4 e M2.2–M2.4 documentais em 24/10/2026; M2.1 e aceite integral M2 pendentes. BlindPay em E3; nenhum runtime financeiro novo ativo. |

## PRD-01 — Telegram

**Implementado:** API de consultas, persistência e migrações, integração MCP stdio/HTTP, envio/recebimento Telegram, correlação exata por Reply, atribuição à pergunta original, follow-up e orientação para texto solto. Cadastro privado via `/register`, revisão, confirmação e recuperação de rascunho foram adicionados separadamente ao núcleo inicial.

**Milestones e pendências:** M1 e M3 têm todos os itens marcados. M2 mantém Claude Desktop adiado. M4 tem consulta e follow-up aceitos, mas a demonstração simultânea com especialistas reais está adiada e os itens de exclusividade/atribuição seguem sem marcação. M5 permanece aberto, embora README e tratamentos de erro já existam. A confirmação do cadastro pelo chat continua pendente no PRD. A proposta de avaliação da seção 11 pertence ao PRD-05 e não está implementada.

**Evidência:** [PRD, seções 8 e 12](PRD-MVP-Hackathon-Telegram.md), [README](../../README.md), [serviço de consultas](../../src/services/call-service.ts), [MCP](../../src/mcp/server.ts), [cadastro Telegram](../../src/telegram/registration.ts) e entradas do WORKLOG de 2026-09-28 a 2026-10-06. A existência de implementação posterior não autoriza marcar itens antigos automaticamente.

## PRD-02 — Pagamentos Solana

**Implementado:** programa de escrow, depósito assinado pelo comprador, verificação on-chain, retenção de respostas até liquidação finalizada, divisão, reembolso, tentativas limitadas, recibos e novo cofre a cada follow-up. M1–M8 têm aceite registrado, incluindo benchmark de dez ciclos na devnet.

**Extensões:** orçamento cumulativo e por sessão, reservas concorrentes, intenções de depósito, recuperação, interrupção de respostas e `npm run test:live` estão implementados e documentados; os checklists das seções 13 e 14 aguardam confirmação. A política atual usa `ASKHUMAN_TOTAL_BUDGET`, substituindo o limite histórico por chamada. M9, de múltiplos especialistas integrados por rodada, continua opcional e não implementado; suporte do contrato a até três beneficiários não conclui essa jornada de produto.

**Evidência:** [PRD, seções 8, 13 e 14](PRD-MVP-Pagamentos-Solana.md), [benchmark devnet](../solana-devnet-benchmark-2026-10-03.md), [programa](../../programs/askhuman_escrow/src/lib.rs), [serviço financeiro](../../src/payments/service.ts), [launcher](../../scripts/live-test.ts) e WORKLOG de 2026-10-01 a 2026-10-04. Evidência limitada a devnet/localnet e ativos de teste; não é lançamento financeiro em produção.

## PRD-03 — Privacidade e cobrança do especialista

**Implementado e aceito:** M1–M6 cobrem alias estável, identidade oculta por padrão, divulgação conforme janela e consentimento, compra/verificação atômica da janela, expiração, checkout de carteira, comandos autenticados, preferências por chamada, cobrança gratuita/paga e validação de rodadas mistas. O PRD e o WORKLOG registram a aceitação final.

**Limites:** nome e contato dependem da política de divulgação; dados privados de cadastro não são automaticamente públicos. Aceite deste recorte não implementa reputação, avaliação de respostas, preço livre por especialista ou o painel do Mini App. Evoluções fora do recorte continuam no roadmap próprio.

**Evidência:** [PRD, seção 8](PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md), [preferências](../../src/preferences/service.ts), [projeção pública](../../src/preferences/public-expert.ts), [janelas de identidade](../../src/identity-windows/service.ts) e WORKLOG de 2026-10-04 a 2026-10-06.

## PRD-04 — Mini App Telegram

**Implementado e aceito em M1:** contrato de produto/distribuição, catálogo inicial, direção visual, tokens, assets e protótipo de 14 telas. Evidência histórica de QA do protótipo: 196 combinações de tela, tema e largura. O aceite M1 não representa implantação do Mini App.

**Falta implementar:** M2, autenticação, sessões e cadastro individual/empresa; M3, painel Earned e histórico; M4, configurações e integração da janela; M5, redesign integrado do checkout e homologação nos clientes. Formulário da landing e cadastro pelo chat não concluem esses milestones. Limites de desempenho, licença de assets e validação em dispositivos continuam descritos no guia M1.

**Evidência:** [PRD, seção 17](PRD-MVP-Mini-app-Telegram.md), [guia e limites M1](../mini-app-m1/README.md) e WORKLOG de 2026-10-05/06.

## PRD-05 — Avaliação de respostas

**Estado:** somente especificação aprovada em conversa. Não há implementação registrada do conjunto rotulado/harness M1, baseline obrigatório M2, gate/tradução M3, qualidade M4, originalidade M5 ou simulação de bônus M6. Todos os milestones permanecem abertos.

**Bloqueio M7:** bônus com efeito financeiro exige contestação, múltiplos especialistas, programa ponderado testado/auditado e confirmação explícita. Feedback por resposta no PRD-07 não equivale a esse pipeline. A retenção financeira existente também não constitui gate de validade. Números de migração propostos no PRD precisam ser reconciliados com as migrações atuais antes da implementação; não presumir que a migração 014 da landing implementou avaliação.

**Evidência:** [PRD, seções 1 e 12](PRD-MVP-Avaliacao-de-Respostas.md), [limites da implementação de interação](../expert-agent-interaction.md) e WORKLOG de 2026-10-07. O [review conversacional de 2026-10-04](../consultation-agent-evaluation.md) é uma análise simulada de instruções, não um pipeline de avaliação em execução.

## PRD-06 — Landing de pré-cadastro

**Implementado:** landing e aviso de privacidade em inglês/português, captura privada `pending_review`, consentimento, validação, idempotência, controles de abuso, revisão operacional, limpeza de retenção e métricas agregadas. Hosting Vercel/Neon, papéis restritos e armazenamento privado de relatórios têm implementação e publicação registradas no guia operacional.

**Publicação registrada:** o guia informa release público em 2026-10-18, posterior ao status inicial do PRD que ainda descreve requisitos de publicação como pendentes. Esse cabeçalho é histórico e não deve ocultar a publicação documentada. Esta revisão não consultou a disponibilidade atual do serviço.

**Pendências e limites:** M1–M5 continuam sem marcação até confirmação explícita. Domínio personalizado segue adiado. Diferenciar QA visual local histórico dos checks HTTP/de persistência de cada release; o guia não afirma nova inspeção visual em navegador na última publicação. Pré-cadastro não ativa conta, credenciamento, pagamento ou admissão automática.

**Evidência:** [PRD, seções 10–15](PRD-Landing-Pre-Cadastro-Especialistas.md), [guia operacional e publicação](../expert-landing.md), [implementação](../../src/expert-landing) e WORKLOG de 2026-10-13 a 2026-10-18.

## PRD-07 — Interação especialista–agente

**Implementado:** M1, perguntas estruturadas e barreiras de privacidade; M2, perfil profissional público separado dos dados privados com consentimento/revogação; M3, investigação persistente, histórico, retomada, relatório e custos; M4, feedback privado com compartilhamento selecionado, recibo autenticado e reconciliação. M1/M2/M3 têm confirmação explícita registrada; M4 aguarda confirmação.

**Validação MTEST:** cinco rodadas, retomada e variantes foram exercitadas com participantes nativos independentes e fronteiras externas sintéticas. Permanecem revisão humana S4, pacote integral de vídeo S5 e aceite. Houve falha na captura financeira e interrupção de repetição por cota; o usuário dispensou novas repetições havendo evidência suficiente. Não apresentar isso como aprovação de todos os critérios.

**Dependências:** novos envios/cotações requerem revisor nativo ativo e parecer válido; ausência ou timeout mantém bloqueio. Documentos P2 permanecem desabilitados, com requisitos de arquivos pendentes. Retenção/exclusão, backups e demais decisões operacionais impedem declarar piloto real liberado.

**Evidência:** [PRD, seções 14–16](PRD-Melhoria-Interacao-Especialista-Agente.md), [guia técnico](../expert-agent-interaction.md), [serviço](../../src/interactions/service.ts), [relatório](../../src/interactions/report.ts) e WORKLOG de 2026-10-16 a 2026-10-19. Evidências locais de MTEST são apontadas pelo guia; não são artefatos públicos garantidos.

## PRD-08 — Integração WhatsApp

| Milestone | Implementado e aceito | O que falta para concluir |
| --- | --- | --- |
| M0 | Sessão de desenvolvimento, pareamento, mensagem fixa, restauração, reconexão e revogação reais; concluído e confirmado em 2026-10-21. | Nenhuma pendência do recorte M0; não substitui validações posteriores. |
| M1 | Identidades, namespace/conta fixados, vínculo, preferência e exclusão entre canais; aceite parcial e prova real de posse. | Jornada autenticada de vínculo com cadastro existente e confirmação na origem. O participante somente WhatsApp não exige Telegram artificial. |
| M2 | Transporte durável, inbox/outbox, entrega/leitura, Reply exato, recuperação sem reenvio e persistência real; concluído e confirmado em 2026-10-21. | Nenhuma pendência do recorte M2; transporte não conclui consulta de produto. |
| M3 | Cadastro sem Telegram, revisão, participação gratuita, consentimento, STOP/START e convites locais; implementação aceita em 2026-10-22. | Configurar/verificar inspeção contextual nativa e executar convites reais, cancelamento, expiração, ACCEPT exato e recuperação. |
| M4 | Consulta gratuita, consumo único de convite, follow-up, atribuição/histórico/relatório e feedback; implementação isolada aceita em 2026-10-23. | Ciclo gratuito completo real no transporte pareado com privacidade e recuperação observáveis. |
| M5 | CLI privada, admissão, pausa/retomada, contagem de pendências, desligamento e runbook; preparação aceita em 2026-10-23. | Todos os quatro critérios do piloto: pré-requisitos/participantes autorizados, armazenamento/backup/restauração/retenção/suporte, operação real e revisão de riscos/custos. |
| M6 | Capacidade paga separada, carteira/cobrança, gates de depósito, prazo, retenção e recuperação; implementação isolada aceita em 2026-10-23. | Cenários financeiros no Baileys real após pré-requisitos e autorização específica. Capacidade paga continua desativada por padrão. |

**Evidência:** [PRD atual, seções 8–10](PRD-MVP-Integracao-WhatsApp.md), [Baileys](../whatsapp-baileys.md), [operações M4–M6](../whatsapp-operations.md), [consultas](../../src/whatsapp/consultations.ts) e WORKLOG de 2026-10-21 a 2026-10-23. Cloud API é histórico separado; seus testes não validam Baileys. Testes de M4/M6 usam inspetor, socket e gateways financeiros sintéticos; não comprovam consulta/transação real.

## PRD-09 — Macro de pagamentos invisíveis

**Continuidade:** implementação pausada pelo usuário até nova orientação. Preservados escopo, entregas parciais, aceites e pendências abaixo; a pausa não altera flags, serviços ou obrigações financeiras existentes.

**Objetivo:** coordenar a evolução pós-MVP para carteira do titular, patrocínio de taxas, entrada/saída fiduciária, aprovação por operação, delegação e vault. MCP permanece a única interface proposta para agentes; x402/MPP ficam fora do pacote.

**Implementado / status:** **Parcial.** E0/M1 tem inventário de modelos/estados/rotas, precedência e divergências, contratos TS `financial.v1`, interfaces `WalletProvider`, `FiatRailProvider`, `FeeSponsor`, `PaymentAuthorizer`, `ChainEscrow` e harness offline com validação estrita, idempotência concorrente, timeout, correlação, moeda/rede/ativo e erros tipados. E0/M2 tem matriz de provedores, titularidade/custódia por evento, custos, responsabilidades propostas, prova parcial Privy e avaliação documental fiat. Preflight BlindPay é evidência histórica; sua configuração, termos, cadastro e homologação específica pertencem a E3/M1–M4, ainda não implementados. O módulo permanece isolado do runtime; não há novas rotas, SDK ou migração. A base dos PRD-02/03 permanece preservada; verificação local sintética e observação externa são evidências distintas.

**Estado da especificação:** Proposta no escopo global; contratos E0/M1 implementados e aceitos. **Status da execução:** E0 parcial; M1 implementado/verificado; M2 com matriz e prova parcial; demais milestones/etapas não iniciados. **Aceite:** M1.1–M1.4 e entregas documentais M2.2–M2.4 confirmados em 24/10/2026 pelo pedido de marcar checkboxes e publicar em nova branch. M2.1, provas completas e aprovação integral M2 permanecem pendentes; nenhum fornecedor contratado/homologado ou produção autorizada. **Publicação:** fonte `6cca5b7` publicada em [e0/fundacao-e-contratos](https://github.com/IagoPrandi/asklayer/tree/e0/fundacao-e-contratos), confirmada no remoto em 24/10/2026; recibo no WORKLOG. Direções D1–D13 e proposta D-E0-1 não equivalem a aceite de produção.

**Pendências:** em E0/M2, completar M2.1/provas wallet/sponsor (controle/recuperação, políticas/revogação e patrocínio), decidir candidatos desse recorte e obter aceite integral, preservando a aprovação documental M2.2–M2.4. Em E3, configurar/homologar BlindPay, incluindo credenciais/ambiente, termos/tos_id, cliente/wallet, Pix/USDB, payout, expiração/reembolso e webhooks/conciliação; esse onboarding não bloqueia E0 e continua obrigatório antes de habilitar fiat. Fechar condições comerciais/jurídicas. E0/M3–M4 precisam persistência/eventos/reconciliação, migração/rollback e segurança. Permanecem adequação estrutural do pacote e decisões de gatilho da carteira, dependência do piloto, assinatura de testes, projeção MCP futura e contabilização de reembolsos; baseline E0 já registrado. Definir responsáveis e orçamento antes de testes externos com custo. Caminho mínimo e aceites históricos preservados: E0 → E1 → E2 → E4 → E7; E3 para Pix/saque; E5/E6 opcionais.

**Evidência:** [macro e etapas](AskHuman-PRDs-Pagamentos-Invisiveis-v2/00-PRD-MACRO-Pagamentos-Invisiveis.md), [inventário/contratos](../payments/architecture.md), [custódia](../payments/trust-matrix.md), [provedores e evidência sandbox](../payments/provider-capabilities.md), [schemas](../../src/financial/contracts/schema.ts), [testes](../../test/financial-contracts.test.ts) e WORKLOG, entradas E0 M1/M2 de 2026-10-24. Tipos, lint, build e testes locais; fontes oficiais e observações autenticadas com limites registrados. Auditoria estrutural histórica permanece separada da entrega técnica.

## Manutenção obrigatória

Aplicar a skill [askhuman-prd-governance](../../.claude/skills/askhuman-prd-governance/SKILL.md) para executar esta governança. Ela mantém o fluxo de atualização e inclui um verificador somente de leitura para inventário, IDs, seções detalhadas, UTF-8 e links locais. Executar da raiz do checkout:

```powershell
python .claude/skills/askhuman-prd-governance/scripts/check_prds.py --root .
```

O verificador inclui arquivos numerados como `00-PRD-*.md` e confere a cobertura hierárquica: PRDs independentes e macros neste consolidado; etapas nos vínculos declarados pelo macro. Ele não confirma implementação, aceite, links remotos ou validade das evidências; esses pontos exigem revisão. Sua execução não substitui a revisão estrutural por `prd-etapas` nem altera status de execução.

1. **Novo PRD:** incluir PRDs independentes e macros nesta visão geral e em uma seção detalhada, com ID estável, objetivo, escopo implementado, status da execução, pendências, evidências e aceite. PRDs de etapa derivados de macro ficam na tabela de etapas da mãe, sem entrada própria neste consolidado; refletir aqui apenas o estado agregado do macro. Consultar o WORKLOG para não reutilizar IDs retirados do índice. Iniciar como `Não iniciado` somente quando não houver implementação prévia.
2. **Mudança de escopo ou implementação:** registrar o desvio dentro do milestone correspondente do PRD responsável pela etapa, inclusive quando já fechado: data, previsto, realizado, motivo, evidência, efeito nos critérios/pendências e referência ao WORKLOG. Reconciliar a especificação afetada e preservar o aceite original; novo escopo ou mudança funcional tem verificação e aceite próprios. Retificação documental não reabre o milestone automaticamente. Atualizar aqui apenas o estado agregado atual quando requisitos, entregas, bloqueios, aceite ou publicação mudarem, sem trazer a cronologia dos ajustes para este consolidado. A tarefa só termina com PRD específico, mãe, consolidado e WORKLOG coerentes.
3. **Confirmação:** registrar aceite explícito com data e alcance exato. Marcar somente itens autorizados no PRD específico; refletir esse alcance aqui sem transformar aceite parcial em conclusão integral.
4. **Renomeação, movimentação ou substituição:** atualizar caminhos e referências; preservar o ID. Se o PRD for substituído/arquivado, registrar o motivo e o sucessor, sem apagar seu histórico. Documentos operacionais e arquivos históricos não viram novos PRDs ativos automaticamente.
5. **Verificação:** listar os PRDs existentes, conferir uma entrada por PRD independente/macro e cobertura das etapas pela mãe, links locais, evidências, datas e ausência de contradição entre status/aceite. Ler arquivos ignorados também: `docs/PRDs` está sob regra local de ignore e isso não os exclui do inventário nem autoriza force-add/publicação.
6. **Registro:** manter aqui somente a versão/data atuais e o estado consolidado. Registrar histórico de modificações e auditorias exclusivamente no WORKLOG, com documentos abertos, alterações, checks e limites. Evidência histórica não vira nova execução. Ausência de evidência deve aparecer como `não verificado`, nunca como sucesso presumido.

Modelo para uma nova entrada detalhada:

```text
PRD-ID — título e link
Objetivo:
Implementado:
Status técnico e escopo:
Milestones e aceite do usuário (data/alcance ou pendente):
Pendências e bloqueios:
Evidência (código, guia e entrada datada no WORKLOG):
```
