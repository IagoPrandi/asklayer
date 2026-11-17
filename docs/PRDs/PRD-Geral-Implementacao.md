# PRD geral de implementação — AskHuman

**Última revisão:** 2026-11-17 (America/Sao_Paulo).
**Versão:** 0.64 · PRD-21: M21.1 aprovado pelo usuário; M21.2 a M21.4 aprovados por critérios em 2026-11-17. Worker WhatsApp reativado na AWS em 2026-11-17 por pedido do usuário (canal ativo na janela 09h–21h, sem participantes). **Status da execução:** Parcial — lançamento da interação gratuita consolidado no PRD-19, com PRD-20 M3 aceito no recorte implementado/ensaiado e infraestrutura de teste removida; integração pública e dívidas M10/carga/cota/recuperação em M5 pendentes; pagamentos permanecem em etapa posterior e sua evolução pausada. Landing institucional PRD-09 integrada à main e publicada/verificada em produção por solicitação expressa em 2026-11-01, incluindo termos, navegação, conversa animada, suporte compartilhado com PRD-06 em `support@askhuman.com` e lista de espera do MCP (merge `125974c`, origem pública corrigida para www.useaskhuman.com); aceite dos milestones e comprovações jurídicas/operacionais pendentes. Núcleo de interação implementado; M4 revisado e aceito; MTEST validado; M7/M8 reais e correção de feedback sem pedido de confirmação verificados e aceitos em 2026-10-24 no recorte registrado. Mini App Telegram arquivado.

**Escopo:** vinte e um PRDs: nove anteriores, o pacote de pagamentos invisíveis (macro e etapas E0–E7), o PRD-19 de lançamento da interação gratuita, o PRD-20 de infraestrutura Neon/AWS e acesso público derivado de M1/M2 e o PRD-21 de contas, conexão MCP self-service e portais, suas entregas e pendências.

**Entrega atual (17/11/2026):** worker WhatsApp reativado na AWS por pedido do usuário, com a imagem e a sessão validadas em 15/11 (readiness 200, lease único); PRD-21 M21.1/M21.2 aprovados. O parágrafo a seguir registra o estado de 15/11. **Antes:** API gratuita publicada/verificada em interaction-dev, deployment 2 completed/Node 24, 33 checks HTTPS/SDK e chave pessoal confirmada; revisão/avaliação/pagamentos ausentes. Worker compatível recriado em Ohio, conectado à mesma conta e verificado com readiness 200/lease único. Por escolha explícita “Remover após a validação”, foi parado e sua infraestrutura descartada após backup cifrado/restaurado da sessão atualizada. Resultado: API externa disponível, atendimento WhatsApp indisponível após descarte, zero especialistas/consultas/envios/finanças. M4 sem aceite; M5/jornada real/capacidade/cota/recuperação continuam pendentes. Evidência local anterior 85 testes/11 suítes mais catálogo adicional preservada.

## Objetivo e uso

**Fonte publicada atual:** `origin/feat/free-runtime-launch`, commit `4aa34a6ab62b4ada03c6b8d2e4eeec6966fe64a0`, push e SHA remoto idêntico conferidos em 2026-11-15. Inclui os commits M2/M3 anteriormente locais e o acesso público M4/política gratuita, testes/runbooks e PRDs atuais. Oito testes rápidos passaram; os 244 arquivos da fonte conferem com a release anteriormente verificada. Evidências locais/hospedadas anteriores mantêm suas datas e limites. API Neon deployment 2 permanece; AWS foi removida por escolha do usuário. Publicação Git não aceita milestones, não integra main nem reativa atendimento WhatsApp. WORKLOG, “Publish pending free-runtime changes to the existing Git branch”.

Permitir identificar o objetivo de cada PRD, o que já foi implementado, o status técnico, o aceite do usuário e o que falta para concluir. Consultar este documento antes de criar um PRD ou trabalhar em uma entrega existente; abrir também o PRD específico e suas evidências.

As informações abaixo consolidam os PRDs, os guias de implementação, o código correspondente e o [WORKLOG](../../WORKLOG.md). Evidências de publicação são históricas; a verificação local de M4 em 2026-10-24 está discriminada no PRD-07, sem presumir nova execução das demais evidências. Publicação na branch, publicação em produção, conclusão técnica e aceite são estados distintos.

**Publicação documental verificada:** o plano de interação corrigido, o aceite de MTEST e o arquivamento do Mini App foram publicados em `docs/pendencias-interacao-agente-especialista`, commit `cd1cb3a4c998c5e362440757ea79ff444e55fb64`, com SHA remoto conferido em 2026-10-24. Evidência: WORKLOG, “Publication receipt — corrected interaction milestones”. Não representa merge na main ou deploy de produto.

**Publicação de M4 verificada:** revisão de feedback, aceite explícito e registro da falha incidental WhatsApp M6 publicados na mesma branch, commit `5fd4540d0e7f664cf6d86c798c59b9a355529b5d`, com SHA remoto idêntico conferido em 2026-10-24. Evidência: WORKLOG, “Publication receipt — accepted interaction M4”. Publicação documental sem merge na main ou deploy de produto; M7/M8 e a falha M6 permanecem pendentes.

**Publicação de M7/M8 verificada:** implementação, testes, evidências documentadas e aceite explícito de M7/M8, dos critérios reais WhatsApp M3/M4 e da correção de feedback publicados na mesma branch, commit `185c666dfcdb6051b57e486c607be6ed9f2a901e`. O SHA remoto foi conferido idêntico em 2026-10-24. As ressalvas de evidência real são preservadas; a falha histórica M6 não foi diagnosticada por essa publicação. Evidência: WORKLOG, “Publication receipt — accepted interaction M7/M8”. Sem merge na main, piloto, transação ou deploy de produção; artefatos privados locais não foram publicados.

**M10 branch publication verified (2026-10-25):** session implementation, migration 026, tests and documentation were published to `origin/docs/pendencias-interacao-agente-especialista`, source commit `588b6c0b1fb41130558ec4bfb845890ee6af9f57`. The remote SHA matched after push. Source/test hashes match the recorded local verification. Revised real-channel/financial validation and explicit M10 acceptance remain pending. No milestone was ticked, main merged, private evidence published or production deployed. Evidence: WORKLOG, “Publication receipt — specialist session M10”.

**Current local integration (2026-10-25):** branch `docs/pendencias-interacao-agente-especialista` at `ed138b2` is integrated into local `main`, based on fetched `origin/main` at `1d2fdcb`, without conflicts or runtime source changes. Remote main publication is not performed in this task. The earlier branch-publication receipts above remain historical. M10 real-channel/financial validation and explicit acceptance, and all other pending work, remain unchanged. No milestone is ticked or production deployed. Evidence: WORKLOG, “Merge specialist interaction branch into local main”.

## Status e critérios

| Status técnico | Significado |
| --- | --- |
| Não iniciado | Existe especificação, sem implementação do escopo registrada. |
| Parcial | Existem entregas, mas faltam funcionalidades ou verificações obrigatórias do escopo. |
| Implementado | O escopo indicado tem implementação e verificação registradas. O aceite ainda deve ser consultado separadamente. |
| Bloqueado | A próxima entrega não pode avançar sem uma dependência identificada. Registrar qual, preservando as entregas existentes. |
| Arquivado | Especificação substituída ou retirada do escopo ativo, com motivo e referência sucessora. |

O status sempre se aplica ao escopo descrito. Um protótipo não conclui o runtime; testes sintéticos não concluem validações reais; feedback do agente não implementa o pipeline de avaliação. Não calcular conclusão pela quantidade de checkboxes: itens têm pesos e limites diferentes. Ausência de checkbox marcado não prova ausência de código.

Somente confirmação explícita do usuário permite marcar milestones. Esta consolidação registra somente os aceites explícitos do usuário e preserva os demais checkboxes, sem conceder habilitações ou autorizações de transação. A publicação na branch solicitada em 2026-10-24 é limitada à entrega documental de M4.

## Visão geral dos PRDs

| ID e PRD | Objetivo | O que foi implementado | Status de implementação | Aceite e principal pendência |
| --- | --- | --- | --- | --- |
| PRD-01 — [MVP Telegram](PRD-MVP-Hackathon-Telegram.md) | Provar consulta e follow-up entre agente MCP e especialista humano. | Backend/PostgreSQL, MCP, webhook, Reply com atribuição, follow-up e cadastro privado pelo chat. M10 adds locally verified invitation/confirmation sessions, full session exclusivity and threshold reminders. | **Parcial** — núcleo funcional implementado; demonstração/aceite completo pendentes. | M1 e M3 marcados; M2/M4 parciais; M10 session revision in PRD-07; M5 aberto. Claude Desktop e demonstração simultânea adiados. |
| PRD-02 — [Pagamentos Solana](PRD-MVP-Pagamentos-Solana.md) | Provar depósito, retenção, liquidação e reembolso por rodada na devnet. | Escrow Anchor, integração backend/MCP, carteira, recibos, follow-ups pagos, orçamentos persistentes e launcher de teste real. M10 adds locally verified invitation/confirmation sessions, full session exclusivity and threshold reminders. | **Implementado no escopo base M1–M8**; extensões têm estados próprios. | M1–M8 marcados. Orçamentos/interrupção e launcher aguardam aceite complementar; M9 opcional não implementado. Revised M10 live validation/acceptance pending. |
| PRD-03 — [Privacidade e cobrança](PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md) | Dar ao especialista controle de identidade e de resposta paga/gratuita. | Alias, projeção redigida, janela paga de identidade, checkout, preferências globais/por chamada e rodadas mistas. | **Implementado** — M1–M6. | M1–M6 marcados; conclusão aceita registrada em 2026-10-06. Não representa habilitação de mainnet. |
| PRD-04 — [Mini App Telegram](PRD-MVP-Mini-app-Telegram.md) | Recorte descontinuado de cadastro, ganhos, histórico e configurações em interface do especialista. | M1: contrato, catálogo, tokens, assets e protótipo de 14 telas, preservados como histórico. | **Arquivado** — descontinuado pelo usuário em 2026-10-24; runtime M2–M5 não implementado. | M1 aceito preservado; M2–M5 retirados do escopo ativo, sem aceite. Sem sucessor de interface definido. |
| PRD-05 — [Avaliação de respostas](PRD-MVP-Avaliacao-de-Respostas.md) | Validar aderência, medir qualidade/originalidade e simular bônus antes da entrega. | Especificação; nenhum componente deste pipeline registrado como implementado. | **Não iniciado**. | Proposta aprovada em conversa; M1–M7 abertos. Bônus real M7 bloqueado pelos pré-requisitos do PRD. |
| PRD-06 — [Landing de pré-cadastro](PRD-Landing-Pre-Cadastro-Especialistas.md) | Capturar inscrições privadas para avaliação antes da admissão de especialistas. | Landing EN/PT, formulário, captura idempotente, consentimento, revisão, retenção, métricas e hosting Vercel/Neon; navegação e contato `support@askhuman.com` publicados em 2026-11-01. | **Implementado**, com revisão atual verificada em produção por GETs e QA; sem nova prova de persistência. | M1–M5 desmarcados, aguardando aceite. Comprovações operacionais e alertas de dependências preservados; publicação não conclui esses critérios. |
| PRD-07 — [Interação especialista–agente](PRD-Melhoria-Interacao-Especialista-Agente.md) | Melhorar perguntas, privacidade, seleção profissional, investigações e feedback; concluir a mecânica de interação no canal real. | M1-M4, MTEST and original M7/M8 accepted; M10 adds invitation-first sessions, confirmed drafts, exclusivity and 50%/80% reminders in local implementation. | **Parcial** for revised M10; original assisted textual flow acceptance preserved. | M10 local regression verified; revised real-channel/financial validation and explicit acceptance pending. |
| PRD-08 — [Integração WhatsApp](PRD-MVP-Integracao-WhatsApp.md) | Permitir participação sem Telegram, preservando privacidade, autoria e finanças. | Sessão e transporte Baileys, identidades, cadastro/consentimento/convites, consultas gratuitas/pagas locais e controles operacionais. M10 adds locally verified invitation/confirmation sessions, full session exclusivity and threshold reminders. | **Parcial** — M0/M2 e recortes M3/M4 concluídos; vínculo aplicável M1, piloto M5 e transporte pago M6 pendentes. | M3/M4 aceitos no recorte registrado; implementação M6 e preparação M5 aceitas. Faltam vínculo real M1 aplicável, ciclo pago real M6 e piloto M5. Revised M10 live validation/acceptance pending. |
| PRD-09 — [Landing institucional](PRD-Landing-Institucional.md) | Apresentar a visão integral, no presente, a quem usa IA e conecta seu agente via MCP, na raiz. | Página EN/PT em `/`, conversa animada em três cenas, diagrama, áreas, confiança, especialistas, FAQ, idioma compartilhado, suporte e termos `/terms`; integrada à main e publicada em www.useaskhuman.com. Lista de espera do MCP (e-mail e consentimento, migration 027) publicada em 2026-11-01. | **Implementado** — build completo, TypeScript, ESLint, 20 testes e 22 verificações HTTP em cada ambiente de release; QA Chromium registrado no WORKLOG. | M1/M2 desmarcados, aguardando aceite. Produção expressamente autorizada e verificada em 2026-11-01; revisão jurídica/comercial, claims operacionais e alertas de dependências permanecem pendentes. Lista de espera publicada e verificada (integração com Postgres, gravação real em preview, checks em produção); aceite pendente. |

| PRD-10 — [Macro: invisible payments](AskHuman-PRDs-Pagamentos-Invisiveis-v2/00-PRD-MACRO-Pagamentos-Invisiveis.md) | Financial architecture and Web3 abstraction. | Historical E0/M1 and documentary M2 on financial branch. | **Parcial; pausado**. | Historical acceptance preserved; remaining E0 and E1–E7 pending. |
| PRD-11 — [E0: financial foundation](AskHuman-PRDs-Pagamentos-Invisiveis-v2/01-PRD-E0-Fundacao-e-Contratos.md) | Contracts, trust and provider assessment. | M1 and documentary M2.2–M2.4 on financial branch. | **Parcial; pausado**. | Accepted historically; M2.1, wallet/sponsor proofs and M3–M4 pending. |
| PRD-12 — [E1: identity and wallets](AskHuman-PRDs-Pagamentos-Invisiveis-v2/02-PRD-E1-Identidade-e-Carteiras.md) | User identity and wallets. | Specification. | **Não iniciado**. | Implementation, verification and acceptance pending. |
| PRD-13 — [E2: invisible fees](AskHuman-PRDs-Pagamentos-Invisiveis-v2/03-PRD-E2-Taxas-Invisiveis.md) | Fee sponsorship. | Specification. | **Não iniciado**. | Implementation, verification and acceptance pending. |
| PRD-14 — [E3: fiat on/off ramp](AskHuman-PRDs-Pagamentos-Invisiveis-v2/04-PRD-E3-Fiat-On-Off-Ramp.md) | Fiat payments and provider validation. | Specification and historical partial preflight. | **Não iniciado**. | Validation, implementation and acceptance pending. |
| PRD-15 — [E4: per-consultation approval](AskHuman-PRDs-Pagamentos-Invisiveis-v2/05-PRD-E4-Aprovacao-Por-Consulta.md) | Explicit transaction approval. | Specification. | **Não iniciado**. | Implementation, verification and acceptance pending. |
| PRD-16 — [E5: delegated authorization](AskHuman-PRDs-Pagamentos-Invisiveis-v2/06-PRD-E5-Autorizacao-Delegada.md) | Agent autonomy within authorized limits. | Specification. | **Não iniciado**. | Implementation, verification and acceptance pending. |
| PRD-17 — [E6: on-chain vault](AskHuman-PRDs-Pagamentos-Invisiveis-v2/07-PRD-E6-Vault-Orcamento-Onchain.md) | Pre-funded budget with on-chain limits. | Specification. | **Não iniciado**. | Implementation, verification and acceptance pending. |
| PRD-18 — [E7: pilot and production](AskHuman-PRDs-Pagamentos-Invisiveis-v2/08-PRD-E7-Piloto-Producao.md) | Security and operational release gates. | Specification. | **Não iniciado**. | Security, operational and acceptance gates pending. |
| PRD-19 — [Lançamento gratuito](Lancamento/PRD-Lancamento-Interacao-Gratuita.md) | Conectar usuários e especialistas pelo fluxo gratuito existente, sem revisão/avaliação/pagamentos no primeiro recorte. | Runtime local e infraestrutura derivada PRD-20; política explícita sem revisão, fluxo de conexão e ferramentas públicas preparados/verificados localmente. | **Parcial** — API atual hospedada/verificada; worker reativado na AWS em 17/11/2026 por pedido do usuário (readiness 200, lease único), sem participantes. | M1/M2/M3/M6 iniciais pendentes de evidência/aceite; M4/M5 posteriores. Publicação coordenada, canal real, cota e operação pendentes. |
| PRD-20 — [Infraestrutura Neon/AWS](Lancamento/PRD-Infraestrutura-Neon-AWS-M1-M2.md) | Hospedar MCP/dados na Neon e o Baileys persistente na AWS, com isolamento e orçamento zero de desembolso. | M1/M2 aceitos; M3 ensaiado/aceito e removido; M4 identidade/HTTPS/limites no desenvolvimento; novo fluxo gratuito sem revisão verificado localmente. | **Parcial** — API M4 atual hospedada; worker reativado na AWS em 17/11/2026 (mesma imagem/sessão de 15/11), sem participantes. | M4 sem aceite; M5.6–M5.8 reais, release coordenada e operação/cota/restore pendentes. Sem exigência de revisor/avaliador no primeiro lançamento. |
| PRD-21 — [Contas, conexão MCP e portais](Lancamento/PRD-Contas-Conexao-MCP-Portais.md) | Conexão self-service do MCP por OAuth/chave para Claude, ChatGPT e outros clientes; portais do usuário, do especialista e do admin na Vercel. | M21.1 aprovado pelo usuário; M21.2 (contas Better Auth, migration 031, roles, CLI de admin) , M21.3 (OAuth 2.1 com DCR/CIMD/PKCE, consentimento, `/mcp` com JWT de audiência exata e `ah_`) e M21.4 (portal `/app`: conexão por cliente, chaves, apps conectados, atividade, desativação) aprovados por critérios em 17/11/2026, sem integração na Vercel. | **Parcial** — M21.1–M21.4 aprovados; M21.5 a seguir. | M21.5–M21.6 por critérios (D-E21-6); M21.7 e DoD exigem confirmação. |

## PRD-01 — Telegram

**Session revision:** PRD-07 M10 now governs invitation-first delivery, confirmed drafts, full session exclusivity and 50%/80% reminders. Migration 026/local verification and revised real-channel acceptance have their own status; earlier milestones below remain historical and accepted only for their documented scope.

**Implementado:** API de consultas, persistência e migrações, integração MCP stdio/HTTP, envio/recebimento Telegram, correlação exata por Reply, atribuição à pergunta original, follow-up e orientação para texto solto. Cadastro privado via `/register`, revisão, confirmação e recuperação de rascunho foram adicionados separadamente ao núcleo inicial.

**Milestones e pendências:** M1 e M3 têm todos os itens marcados. M2 mantém Claude Desktop adiado. M4 tem consulta e follow-up aceitos, mas a demonstração simultânea com especialistas reais está adiada e os itens de exclusividade/atribuição seguem sem marcação. M5 permanece aberto, embora README e tratamentos de erro já existam. A confirmação do cadastro pelo chat continua pendente no PRD. A proposta de avaliação da seção 11 pertence ao PRD-05 e não está implementada.

**Evidência:** [PRD, seções 8 e 12](PRD-MVP-Hackathon-Telegram.md), [README](../../README.md), [serviço de consultas](../../src/services/call-service.ts), [MCP](../../src/mcp/server.ts), [cadastro Telegram](../../src/telegram/registration.ts) e entradas do WORKLOG de 2026-09-28 a 2026-10-06. A existência de implementação posterior não autoriza marcar itens antigos automaticamente.

## PRD-02 — Pagamentos Solana

**Session revision:** PRD-07 M10 now governs invitation-first delivery, confirmed drafts, full session exclusivity and 50%/80% reminders. Migration 026/local verification and revised real-channel acceptance have their own status; earlier milestones below remain historical and accepted only for their documented scope.

**Implementado:** programa de escrow, depósito assinado pelo comprador, verificação on-chain, retenção de respostas até liquidação finalizada, divisão, reembolso, tentativas limitadas, recibos e novo cofre a cada follow-up. M1–M8 têm aceite registrado, incluindo benchmark de dez ciclos na devnet.

**Extensões:** orçamento cumulativo e por sessão, reservas concorrentes, intenções de depósito, recuperação, interrupção de respostas e `npm run test:live` estão implementados e documentados; os checklists das seções 13 e 14 aguardam confirmação. A política atual usa `ASKHUMAN_TOTAL_BUDGET`, substituindo o limite histórico por chamada. M9, de múltiplos especialistas integrados por rodada, continua opcional e não implementado; suporte do contrato a até três beneficiários não conclui essa jornada de produto.

**Evidência:** [PRD, seções 8, 13 e 14](PRD-MVP-Pagamentos-Solana.md), [benchmark devnet](../solana-devnet-benchmark-2026-10-03.md), [programa](../../programs/askhuman_escrow/src/lib.rs), [serviço financeiro](../../src/payments/service.ts), [launcher](../../scripts/live-test.ts) e WORKLOG de 2026-10-01 a 2026-10-04. Evidência limitada a devnet/localnet e ativos de teste; não é lançamento financeiro em produção.

## PRD-03 — Privacidade e cobrança do especialista

**Implementado e aceito:** M1–M6 cobrem alias estável, identidade oculta por padrão, divulgação conforme janela e consentimento, compra/verificação atômica da janela, expiração, checkout de carteira, comandos autenticados, preferências por chamada, cobrança gratuita/paga e validação de rodadas mistas. O PRD e o WORKLOG registram a aceitação final.

**Limites:** nome e contato dependem da política de divulgação; dados privados de cadastro não são automaticamente públicos. Aceite deste recorte não implementa reputação, avaliação de respostas, preço livre por especialista ou o painel do Mini App. Evoluções fora do recorte continuam no roadmap próprio.

**Evidência:** [PRD, seção 8](PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md), [preferências](../../src/preferences/service.ts), [projeção pública](../../src/preferences/public-expert.ts), [janelas de identidade](../../src/identity-windows/service.ts) e WORKLOG de 2026-10-04 a 2026-10-06.

## PRD-04 — Mini App Telegram

**Implementado e aceito em M1:** contrato de produto/distribuição, catálogo inicial, direção visual, tokens, assets e protótipo de 14 telas. Evidência histórica de QA do protótipo: 196 combinações de tela, tema e largura. O aceite M1 não representa implantação do Mini App.

**Estado atual:** Arquivado por decisão explícita do usuário em 2026-10-24, sem sucessor definido. M2–M5 não implementados foram retirados do escopo ativo; não são entregas concluídas nem pendências do roadmap. Protótipo, evidências e aceite M1 permanecem acessíveis. O arquivamento não descontinua o bot Telegram ou o checkout existente. Evidência: WORKLOG, “Correct interaction scope and discontinue Telegram Mini App”.

**Evidência:** [PRD, seção 17](PRD-MVP-Mini-app-Telegram.md), [guia e limites M1](../mini-app-m1/README.md) e WORKLOG de 2026-10-05/06.

## PRD-05 — Avaliação de respostas

**Estado:** somente especificação aprovada em conversa. O Mini App Telegram está descontinuado e não constitui canal futuro assumido para respostas longas ou revisão por pares; esses recortes requerem definição própria de canal, sem alteração dos milestones ou critérios de avaliação. Não há implementação registrada do conjunto rotulado/harness M1, baseline obrigatório M2, gate/tradução M3, qualidade M4, originalidade M5 ou simulação de bônus M6. Todos os milestones permanecem abertos.

**Bloqueio M7:** bônus com efeito financeiro exige contestação, múltiplos especialistas, programa ponderado testado/auditado e confirmação explícita. Feedback por resposta no PRD-07 não equivale a esse pipeline. A retenção financeira existente também não constitui gate de validade. Números de migração propostos no PRD precisam ser reconciliados com as migrações atuais antes da implementação; não presumir que a migração 014 da landing implementou avaliação.

**Evidência:** [PRD, seções 1 e 12](PRD-MVP-Avaliacao-de-Respostas.md), [limites da implementação de interação](../expert-agent-interaction.md) e WORKLOG de 2026-10-07. O [review conversacional de 2026-10-04](../consultation-agent-evaluation.md) é uma análise simulada de instruções, não um pipeline de avaliação em execução.

## PRD-06 — Landing de pré-cadastro

**Lista de espera do MCP (2026-11-01, publicada):** origem de produção corrigida para www.useaskhuman.com, que antes recusava com 403 os envios do pré-cadastro no domínio público. O PRD-09 reutiliza servidor, origem e limite de envio deste PRD, sem métricas de pré-cadastro, e o Aviso de Privacidade passa a cobrir a lista; captura e endpoints de pré-cadastro inalterados. Publicação requer nova versão do aviso, migration 027 e grants. Evidência: nota M3/M5 do PRD-06 e WORKLOG, “MCP access waitlist on the institutional page”.

**Release atual (2026-11-01):** revisões de navegação/FAQ, idioma e suporte publicadas com PRD-09, fonte main `6597712bf06e2cf3215580339b0f4970f5315973`, deployment `dpl_9n2qv3F9hbeBD568yXiFjueCvrZB`, [www.useaskhuman.com](https://www.useaskhuman.com). Somente o contato foi sincronizado em Preview/Production; retenção de 365 dias, versão de consentimento, credenciais e schema preservados. Build, tipos, lint, 20 testes e 22 GETs por ambiente de release passaram. Não houve inscrição, manutenção ou nova prova de persistência. Aceite M1–M5 e comprovações operacionais continuam pendentes. Evidência: WORKLOG, “Institutional production publication and main release”. Os registros anteriores abaixo preservam seus estados históricos.

**FAQ (2026-11-01):** removido o rótulo introdutório da seção de perguntas; a institucional também deixa de exibir o número 05. Títulos e perguntas preservados. Verificação local: WORKLOG, “Remove FAQ eyebrow labels”; aceite e publicação pendentes.

**Links das marcas (2026-11-01):** logos de cabeçalho e rodapé levam à página principal no idioma selecionado. Verificação local registrada no WORKLOG, “Brand links to homepage”; aceite e publicação pendentes.

**Navegação do aviso de privacidade (2026-11-01):** os quatro links de marca e retorno levam à página principal com o idioma selecionado, em implementação e verificação locais. Evidência: WORKLOG, “Privacy notice home links”. Aceite explícito e publicação pendentes; sem alterar os milestones existentes.

**Implementado:** landing e aviso de privacidade em inglês/português, captura privada `pending_review`, consentimento, validação, idempotência, controles de abuso, revisão operacional, limpeza de retenção e métricas agregadas. Hosting Vercel/Neon, papéis restritos e armazenamento privado de relatórios têm implementação e publicação registradas no guia operacional.

**Extensão M2, 2026-10-31:** o PRD-09 acrescenta preferência de idioma compartilhada no site, com remoção do cookie legado `/experts`, atualização do aviso e regressão de idioma/preservação do formulário verificada localmente. O contrato de captura e o aceite histórico permanecem preservados; esse ajuste aguarda aceite complementar. Sem nova prova de persistência nem publicação. Evidência: nota de escopo no M2 do PRD-06 e WORKLOG, “Institutional landing implementation”.

**Contato atual do PRD-06:** `support@askhuman.com`, solicitado em 2026-10-31 e aplicado à configuração local compartilhada, exemplos e launchers. Objetivo/captura preservados; verificação EN/PT, estado do preview e limites no WORKLOG, “Remove indicated landing copy and update support contact”. Revisão de M5 implementada localmente, sem aceite complementar ou mudança de produção; os contatos dos recibos antigos são históricos.

**Publicação registrada:** o guia informa release público em 2026-10-18, posterior ao status inicial do PRD que ainda descreve requisitos de publicação como pendentes. Esse cabeçalho é histórico e não deve ocultar a publicação documentada. Esta revisão não consultou a disponibilidade atual do serviço.

**Pendências e limites:** M1–M5 continuam sem marcação até confirmação explícita. Domínio personalizado segue adiado. Diferenciar QA visual local histórico dos checks HTTP/de persistência de cada release; o guia não afirma nova inspeção visual em navegador na última publicação. Pré-cadastro não ativa conta, credenciamento, pagamento ou admissão automática.

**Evidência:** [PRD, seções 10–15](PRD-Landing-Pre-Cadastro-Especialistas.md), [guia operacional e publicação](../expert-landing.md), [implementação](../../src/expert-landing) e WORKLOG de 2026-10-13 a 2026-10-18.

## PRD-07 — Interação especialista–agente

**Current objective and scope (M10):** invitation-first ordinary chat, private answer confirmation, one non-closed session per specialist and exactly two persisted threshold reminders. Local implementation introduces migration 026 and a shared session service; historical M1-M4/MTEST/M7/M8 acceptance remains valid for its original scope. Technical status: revised M10 is locally implemented and verified, with revised real-channel validation and explicit user acceptance pending. Evidence: [M10 requirements and implementation](PRD-Melhoria-Interacao-Especialista-Agente.md#m10--ordinary-chat-specialist-sessions), [session service](../../src/consultations/expert-session.ts), [integration coverage](../../test/expert-sessions.integration.test.ts) and WORKLOG, "Improve specialist session conversation". No publication or production acceptance is implied.

The paragraphs below retain the original assisted-flow and publication evidence. M10 supersedes their current Reply-only/immediate-submission/assisted-free-expiry behavior; those historical checks do not verify the revised contract.

**Implementado:** M1, perguntas estruturadas e barreiras de privacidade; M2, perfil profissional público separado dos dados privados com consentimento/revogação; M3, investigação persistente, histórico, retomada, relatório e custos; M4, feedback privado com compartilhamento selecionado, recibo autenticado e reconciliação. M1–M4 têm confirmação explícita registrada; M4 aceito em 2026-10-24 mediante “confirmo, publique na branch”, após a revisão abaixo.

**Revisão de M4:** critérios D1–D4 confrontados com código, contratos, snapshots históricos e testes atuais em 2026-10-24. Os cenários de feedback passaram; nenhuma implementação adicional foi identificada no recorte atual. O usuário confirmou esse recorte em 2026-10-24, sem aceitar a falha incidental WhatsApp M6 ou concluir M7/M8. A execução de três suítes teve 52 aprovações e uma falha no cenário pago WhatsApp M6 após liquidação sintética, fora do feedback. A falha está preservada, sem diagnóstico conclusivo ou correção financeira nesta tarefa; não há aprovação da regressão ampla. Banco temporário removido; nenhum transporte real ou modelo foi acionado. Evidências locais: `output/m4-review-2026-10-24/results.json`, `verification.json` e `historical-feedback-check.json`; matriz D1–D4 na seção 15.1 do PRD específico. A revisão preserva as dependências de M7/M8 e o aceite posterior limita-se a M4. Referências: WORKLOG, “Review M4 feedback closure” e “Accept and publish interaction M4”. A publicação na branch foi autorizada separadamente na mesma confirmação.

**Validação MTEST:** o usuário confirmou em 2026-10-24 que MTEST já foi validado; milestone marcado no PRD-07. As cinco rodadas, retomada e variantes nativas existentes sustentam o aceite funcional. Falha histórica do vídeo financeiro e interrupção por cota permanecem documentadas; a dispensa anterior de repetições foi preservada. Essas ressalvas não reabrem MTEST nem afirmam que vídeos/revisões ausentes foram produzidos.

**Dependências:** novos envios/cotações requerem revisor nativo ativo e parecer válido; ausência ou timeout mantém bloqueio. Documentos P2 permanecem desabilitados, com requisitos de arquivos pendentes. Retenção/exclusão, backups e demais decisões operacionais impedem declarar piloto real liberado.

**Fluxo textual assistido aceito, sem evolução financeira:** M7/M8 foram concluídos no recorte aceito em 2026-10-24; M4 já estava aceito. Operação do revisor e ciclo de dados são dependências da camada de validação, sem milestones M5/M6 no PRD-07. Espera e encerramento gratuitos continuam assistidos pelo agente. Recuperação de credencial, pipeline PRD-05 e anexos são evoluções separadas; Mini App foi descontinuado. A [avaliação técnica](../expert-agent-interaction.md#avaliação-do-fluxo-sem-evolução-de-pagamentos-2026-10-24) preserva a evidência histórica dos 48 testes locais; a nova execução de fechamento M4 está separada acima.

**Plano restante:** a [seção 15.1 do PRD-07](PRD-Melhoria-Interacao-Especialista-Agente.md#151-milestones-restantes--fluxo-textual-assistido) mantém o fechamento aceito de M4 como referência e M7 admissão/convites reais → M8 jornada gratuita completa como sequência, agora verificada e aceita em 2026-10-24 no recorte abaixo. IDs preservados; M5/M6 retirados para a camada de validação e M9 removido por orientação explícita do usuário. MTEST validado não integra a fila restante. Os critérios dos PRD-01/08 continuam com seus aceites próprios. A seção 15.2 não inclui mais Mini App no roadmap. Evidência: instrução do usuário e WORKLOG, “Correct interaction scope and discontinue Telegram Mini App”.

**Verificação atual de M7/M8:** runtime isolado em `http://127.0.0.1:3114`; inspeção nativa independente coordenada pelo agente do usuário, sem modelo iniciado pelo servidor. M7 real verificado com o limite de evidência de ACCEPT solto discriminado no PRD-07. M8 tem três respostas corretamente atribuídas, follow-up tardio, histórico após reinício, três feedbacks privados e somente um compartilhamento explicitamente autorizado com entrega comprovada, sem exigir RECEIVED. Coleta encerrada por `stop_responses` no limite original solicitado; relatório final versão 5 concluído com três fontes, zero custo e nenhuma pergunta pendente. A variante adicional de complemento antigo com pergunta nova pendente não foi observada no canal real; não se afirma parada com pergunta pendente. M7/M8 foram aceitos explicitamente em 2026-10-24, com as ressalvas declaradas. Após as correções passaram 78 testes de minimização/fluxo e 36 de feedback, além de contratos de privacidade/MCP, typecheck, lint e build. Falhas históricas permanecem preservadas, sem diagnóstico financeiro ou nova publicação. MCP HTTP local funcionou; a conexão MCP do chat não foi declarada reparada. Evidências e limitações: seção 15.1 do PRD-07 e WORKLOG, “Close real M7/M8 evidence and remove feedback acknowledgement requests”.

**Correção de feedback e pendências:** por solicitação expressa do usuário, novos avisos de feedback não incluem `/feedback_received` nem pedem RECEIVED; Replies não geram orientação de confirmação. Compatibilidade legada silenciosa preserva reconciliação sem reenvio; transporte não comprova compreensão. A mensagem já enviada permanece imutável, entregue com uma tentativa e zero confirmações humanas. O aceite histórico de M4 é preservado; a correção verificada e M7/M8 receberam aceite próprio em 2026-10-24, mediante “confirmo, pode marcar e publicar na branch”. Nenhuma resposta adicional do participante é necessária para este recorte. A operação assistida não entrega scheduler e não libera piloto, cobrança ou produção. Detalhes do encerramento nativo e evidências: WORKLOG, “Close real M7/M8 evidence and remove feedback acknowledgement requests”.

**Evidência:** [PRD, seções 14–16](PRD-Melhoria-Interacao-Especialista-Agente.md), [guia técnico](../expert-agent-interaction.md), [serviço](../../src/interactions/service.ts), [relatório](../../src/interactions/report.ts) e WORKLOG de 2026-10-16 a 2026-10-19. Evidências locais de MTEST são apontadas pelo guia; não são artefatos públicos garantidos.

**Recorte inicial gratuito:** o novo perfil do PRD-19 usa política explícita sem revisão contextual ou avaliação automática, preservando consentimento, atribuição e sessão M10. O contrato revisado e aceites históricos permanecem; a exceção local tem verificação própria e não amplia aceite ou prova de canal real.

## PRD-08 — Integração WhatsApp

**Session revision:** PRD-07 M10 now governs invitation-first delivery, confirmed drafts, full session exclusivity and 50%/80% reminders. Migration 026/local verification and revised real-channel acceptance have their own status; earlier milestones below remain historical and accepted only for their documented scope.

| Milestone | Implementado e aceito | O que falta para concluir |
| --- | --- | --- |
| M0 | Sessão de desenvolvimento, pareamento, mensagem fixa, restauração, reconexão e revogação reais; concluído e confirmado em 2026-10-21. | Nenhuma pendência do recorte M0; não substitui validações posteriores. |
| M1 | Identidades, namespace/conta fixados, vínculo, preferência e exclusão entre canais; aceite parcial e prova real de posse. | Jornada autenticada de vínculo com cadastro existente e confirmação na origem. O participante somente WhatsApp não exige Telegram artificial. |
| M2 | Transporte durável, inbox/outbox, entrega/leitura, Reply exato, recuperação sem reenvio e persistência real; concluído e confirmado em 2026-10-21. | Nenhuma pendência do recorte M2; transporte não conclui consulta de produto. |
| M3 | Implementação aceita em 2026-10-22; inspeção nativa, convites, cancelamento/STOP, expiração e recuperação reais verificados em interação M7. | Critério real aceito em 2026-10-24, com limite de evidência do ACCEPT solto preservado no PRD-07. |
| M4 | Implementação isolada aceita em 2026-10-23; jornada gratuita real observada em M8, com respostas/follow-ups, retomada, feedback selecionado, parada e relatório final. | Recorte real e correção de feedback aceitos em 2026-10-24; limites das variantes adicionais preservados no PRD-07. |
| M5 | CLI privada, admissão, pausa/retomada, contagem de pendências, desligamento e runbook; preparação aceita em 2026-10-23. | Todos os quatro critérios do piloto: pré-requisitos/participantes autorizados, armazenamento/backup/restauração/retenção/suporte, operação real e revisão de riscos/custos. |
| M6 | Capacidade paga separada, carteira/cobrança, gates de depósito, prazo, retenção e recuperação; implementação isolada aceita em 2026-10-23. | Cenários financeiros no Baileys real após pré-requisitos e autorização específica. Capacidade paga continua desativada por padrão. |

**Evidência:** [PRD atual, seções 8–10](PRD-MVP-Integracao-WhatsApp.md), [Baileys](../whatsapp-baileys.md), [operações M4–M6](../whatsapp-operations.md), [consultas](../../src/whatsapp/consultations.ts) e WORKLOG de 2026-10-21 a 2026-10-23. Cloud API é histórico separado; seus testes não validam Baileys. Testes de M4/M6 usam inspetor, socket e gateways financeiros sintéticos; não comprovam consulta/transação real.

**Limite novo de verificação:** a execução incidental de 2026-10-24 no fechamento de feedback PRD-07 teve uma falha no cenário de liquidação/liberação paga WhatsApp M6, com os demais 52 testes aprovados. O PRD-08 registra a evidência e a necessidade de investigação/revalidação, preservando o aceite histórico e os critérios reais pendentes. Não há correção financeira nem nova aprovação de regressão ampla. WORKLOG, “Review M4 feedback closure”.

**Current local evidence (2026-10-25):** revised M10 session/payment and WhatsApp consultation suites pass with synthetic boundaries. The new 114-pass and 39-pass receipts overlap in the session suite and are not summed; execution detail is in WORKLOG. This supersedes an absence of current isolated verification, while preserving the historical failure and its unproven cause. Revised real M6, pilot and M10 user acceptance remain pending; no new production or financial transaction is implied.

**Recorte inicial gratuito:** o novo perfil do PRD-19 usa política explícita sem revisão contextual ou avaliação automática, preservando consentimento, atribuição e sessão M10. O contrato revisado e aceites históricos permanecem; a exceção local tem verificação própria e não amplia aceite ou prova de canal real.

## PRD-09 — Landing institucional

**Lista de espera do MCP em produção (2026-11-01):** por solicitação expressa, publicada no merge `125974c` como `dpl_HXmqDvA7jMUeUq2s1FEoA5fv6faE` (rollback: `dpl_Dg8R8NFAfUazLBTYYwCkpi27eeEX`). Antes da publicação, o teste com Postgres isolado corrigiu o conflito de inserção para a role só de inserção; somente a migration 027 e os grants foram aplicados aos bancos de preview e produção; consentimento `experts-2026-11-01-mcp-waitlist-365-days`; com escolha do usuário, a origem de produção passou a `https://www.useaskhuman.com`, encerrando a recusa 403 de todos os envios no domínio público. Preview com gravação real (registro de teste removido); stage e domínio público com 18 verificações cada e QA no navegador com envios simulados. Aceite pendente. Evidência: WORKLOG, “MCP waitlist production release”.

**Lista de espera do MCP (2026-11-01, implementação local):** a pedido do usuário, a institucional ganha o bloco “Acesso ao MCP” abaixo do diagrama, ligado ao passo 1, que grava e-mail, idioma e consentimento em `mcp_waitlist` (migration 027) por `POST /public/mcp-waitlist`, com role pública só de inserção, repetição silenciosa, retenção compartilhada, limpeza agendada e sem métricas. O Aviso de Privacidade compartilhado com o PRD-06 passa a cobrir a lista. Verificados localmente TypeScript, ESLint, `build:experts`, 23 testes e QA Edge headless em três larguras; integração com Postgres atualizada mas não executada. As pendências desse estado local foram superadas pela publicação acima, exceto o aceite. Evidência: nota M1 do PRD-09 e WORKLOG, “MCP access waitlist on the institutional page”.

**Produção atual e integração com main (2026-11-01):** usuário solicitou expressamente publicação e merge; integração local sem conflitos em `6597712bf06e2cf3215580339b0f4970f5315973`. Preview isolado e produção preparada foram verificados antes da promoção de `dpl_9n2qv3F9hbeBD568yXiFjueCvrZB`; a raiz pública [www.useaskhuman.com](https://www.useaskhuman.com) agora responde 200 com a institucional EN/PT e `/terms`. A release inclui as revisões de copy, apresentação, animação e navegação antes registradas como locais, e o suporte compartilhado do PRD-06. Build completo, tipos, lint, 20 testes e 22 GETs em cada ambiente passaram; detalhes de QA, logs, auditoria de dependências e limites no WORKLOG, “Institutional production publication and main release”. Sem migrations ou backend privado publicado. Autorização de release não é aceite M1/M2, revisão jurídica ou evidência de capacidades operacionais. Parágrafos abaixo registram estados históricos anteriores à release; pendências de publicação neles foram superadas apenas pelo recorte aqui documentado.

**Publicação em branch (2026-11-01):** revisões de landing e termos publicadas em origin/feat/institutional-landing no commit 6f783fd4e0a8d8a7795d96917c78820191256fc5, SHA remoto conferido; inclui os ajustes compartilhados do PRD-06. Evidência: WORKLOG, “Landing updates branch publication receipt”. Aceite, revisão para produção e deploy permanecem pendentes.

**Canais na apresentação de especialistas (2026-11-01):** frase institucional revisada para mencionar WhatsApp e Telegram; verificação local no WORKLOG, “Expert participation channel copy”. Disponibilidade operacional, aceite e publicação pendentes.

**Título do FAQ (2026-11-01):** a institucional passa a usar “Respostas às suas dúvidas.” em português. Verificação local: WORKLOG, “Institutional FAQ title”; aceite e publicação pendentes.

**Títulos de seção (2026-11-01):** removidos os números dos rótulos institucionais; os três passos do diagrama permanecem numerados. Evidência local: WORKLOG, “Remove section heading numbers”. Aceite e publicação pendentes.

**FAQ (2026-11-01):** removido o rótulo introdutório da seção de perguntas; a institucional também deixa de exibir o número 05. Títulos e perguntas preservados. Verificação local: WORKLOG, “Remove FAQ eyebrow labels”; aceite e publicação pendentes.

**Links das marcas (2026-11-01):** logos de cabeçalho e rodapé levam à página principal no idioma selecionado. Verificação local registrada no WORKLOG, “Brand links to homepage”; aceite e publicação pendentes.

**Contato no rodapé (2026-11-01):** o endereço de suporte configurado fica visível e clicável na página institucional. Implementação e verificação locais; aceite e publicação pendentes. Evidência: WORKLOG, “Visible support email in institutional footer”.

**Termos de uso (2026-11-01):** página inicial EN/PT em /terms ligada ao rodapé e ao aviso de privacidade, implementada e verificada localmente. Objetivo: orientar o uso do site e serviços. Evidência: WORKLOG, “Terms of use page”. Revisão jurídica, condições comerciais e aceite explícito pendentes; produção não publicada. M1/M2 permanecem desmarcados.

**Objetivo:** entregar a página geral em `/` com o documento editorial fornecido e revisado, EN/PT e identidade dos experts, no presente, sem referências ao MVP ou a funcionalidades futuras e sem conteúdo editorial acrescentado. O MCP é o canal pelo qual o agente do usuário consulta especialistas. Especialistas continuam direcionados a `/experts`.

**Implementado:** página EN/PT na raiz, as 12 partes editoriais, assets renascentistas existentes, FAQ, links para especialistas e preferência de idioma compartilhada com migração do cookie legado. Por correção explícita do usuário, removidos guia/comandos adicionais e copy próprio dos metadados; título/descrição reutilizam o hero e o rodapé preserva a assinatura em inglês e os rótulos da fonte. “Conecte seu agente” aponta à seção original de desenvolvedores; “Integre AskHuman” aponta à documentação MCP existente. Evidência e impacto nos critérios: nota de escopo M1 do PRD-09 e WORKLOG, “Restore supplied institutional copy”. O PRD-06 mantém seu contrato de captura; esta página não implementa capacidades operacionais dos demais PRDs.

**Status técnico:** implementado e verificado localmente em 2026-10-31: TypeScript, lint afetado, build completo, 19 testes em três arquivos, smoke compilado de páginas/assets/segurança com zero consultas ao banco e QA Chromium EN/PT em cinco larguras mais zoom de 200%. Docker indisponível; usada a exceção de host da skill. O QA do formulário simula apenas analytics/evento agregado e não envia inscrição nem prova persistência. **Aceite:** plano aprovado para implementação em 2026-10-31; entrega não aceita, M1/M2 desmarcados. **Publicação:** preview local `http://127.0.0.1:3101/`, sem deploy remoto.

**Verificação da correção de copy:** TypeScript, lint afetado, os 19 testes, build de assets e QA Chromium foram repetidos após a remoção dos acréscimos. A comparação bidirecional PT confirma ausência de texto editorial extra e presença de todo o copy fornecido, incluindo FAQ e rodapé. Build completo e smoke compilado acima permanecem evidências históricas da implementação inicial. Preview reiniciado com os novos imports; aceite continua pendente.

**Escopo atual do PRD-09:** removidas em EN/PT as notas do hero/cadastro e o rótulo numerado do encerramento indicados pelo usuário; título/CTAs preservados, documento editorial sincronizado e suporte compartilhado atualizado para `support@askhuman.com`. Objetivo permanece a apresentação institucional; implementação local, verificação e preview registrados no WORKLOG, “Remove indicated landing copy and update support contact”. M1/M2 e aceite complementar permanecem pendentes; a publicação de fonte abaixo antecede esta revisão e não a inclui. Sem deploy remoto nesta tarefa.

**Versão reduzida (2026-10-31):** aprovada pelo usuário; substitui as 12 partes por hero com conversa ilustrada (depois animada em três cenas com textos do usuário, janela de chat com rolagem, sem botão de pausa por decisão do usuário, sem efeitos de movimento para movimento reduzido e estática sem JavaScript; nova rota `institutional.js`), “Como funciona” em diagrama (conectar via MCP, perguntar, receber), áreas e confiança com ícones SVG, especialistas com São Jerônimo, FAQ de quatro perguntas e encerramento curto. Removidos manifesto, benefícios, seção/rodapé de desenvolvedores e link do README. Copy PT de ~1.100 para ~510 palavras; altura de 7.255 para 4.541 px (1440) e de 9.794 para 5.926 px (390). Implementação e verificação local: TypeScript, lint, `build:experts`, 19 testes e QA Chromium EN/PT com comparação bidirecional contra a fonte revisada; preview 3101 reiniciado. Aceite complementar pendente. Revisões publicadas em `origin/feat/institutional-landing`, commit `954d6a0e8c43a3f5a6174010c3110b5efb05ea0c`, com SHA remoto conferido em 2026-11-01; sem PR, merge ou deploy. Evidência: nota M1 do PRD-09 e WORKLOG, “Reduced institutional landing with illustrations”.

**Publicação de fonte verificada:** por solicitação explícita do usuário, entrega publicada em `origin/feat/institutional-landing`, commit `e61977e6dd6d86090e5536c5b8570882be9404ab`; SHA remoto conferido idêntico em 2026-10-31. A branch parte da main local em `5d2e916` e não modifica `origin/main`. Os 12 hashes de runtime/testes/QA conferem com os recibos anteriores; não houve nova execução de testes nem comando de deploy nesta publicação. O usuário autorizou especificamente a inclusão do novo PRD-09 ignorado, preservando as alterações locais anteriores de instruções e `.gitignore`. M1/M2 continuam sem aceite. Evidência: WORKLOG, “Institutional landing branch publication receipt”.

**Pendências:** aceite explícito de M1/M2 e da versão reduzida. A revisão das afirmações sobre conexão MCP pública, admissão/avaliação de especialistas, respostas, privacidade e pagamentos reais é pré-requisito de futura publicação, sujeita a autorização própria. Evidência local: `output/playwright/institutional-landing/verification.json` e capturas inspecionadas; nenhuma capacidade dos outros PRDs é declarada concluída por esta landing.

**Evidência:** [PRD-09](PRD-Landing-Institucional.md), [fonte editorial](../../AskHuman-Landing-Page-Institucional.md), [landing](../../src/expert-landing) e WORKLOG, “Institutional landing implementation”.


## PRD-10 — Macro: invisible payments

**Objective:** Financial architecture, Web3 abstraction and roadmap; [package index](AskHuman-PRDs-Pagamentos-Invisiveis-v2/README.md). Privy, BlindPay and Kora are candidates, not approved integrations.

**Status and evidence:** Financial implementation was paused by user decision on 2026-10-24. E0/M1 and documentary M2.2–M2.4 were implemented, verified and accepted historically on branch `e0/fundacao-e-contratos`, commit `7b486324a2122579c44aecb39ecd3220cafbf960`; these contracts and evidence were not integrated into the current tree. Branch publication is not production publication. M2 overall, M3–M4 and E1–E7 remain pending; no new acceptance. See WORKLOG, "Pause payment implementation and assess agent-specialist interaction".

## PRD-11 — E0: financial foundation

**Objective:** Contracts, trust and provider assessment. **Status:** Parcial; pausado; m1 and documentary m2.2?m2.4 on financial branch. **Pending and acceptance:** Accepted historically; M2.1, wallet/sponsor proofs and M3–M4 pending. Accepted deliverables and evidence are historical on the financial branch, not code present in this tree; no new acceptance or complete provider validation. See criteria and dependencies in the [specific PRD](AskHuman-PRDs-Pagamentos-Invisiveis-v2/01-PRD-E0-Fundacao-e-Contratos.md).

## PRD-12 — E1: identity and wallets

**Objective:** User identity and wallets. **Status:** Não iniciado; specification. **Pending and acceptance:** Implementation, verification and acceptance pending. See criteria and dependencies in the [specific PRD](AskHuman-PRDs-Pagamentos-Invisiveis-v2/02-PRD-E1-Identidade-e-Carteiras.md).

## PRD-13 — E2: invisible fees

**Objective:** Fee sponsorship. **Status:** Não iniciado; specification. **Pending and acceptance:** Implementation, verification and acceptance pending. See criteria and dependencies in the [specific PRD](AskHuman-PRDs-Pagamentos-Invisiveis-v2/03-PRD-E2-Taxas-Invisiveis.md).

## PRD-14 — E3: fiat on/off ramp

**Objective:** Fiat payments and provider validation. **Status:** Não iniciado; specification and historical partial preflight. **Pending and acceptance:** Validation, implementation and acceptance pending. See criteria and dependencies in the [specific PRD](AskHuman-PRDs-Pagamentos-Invisiveis-v2/04-PRD-E3-Fiat-On-Off-Ramp.md).

## PRD-15 — E4: per-consultation approval

**Objective:** Explicit transaction approval. **Status:** Não iniciado; specification. **Pending and acceptance:** Implementation, verification and acceptance pending. See criteria and dependencies in the [specific PRD](AskHuman-PRDs-Pagamentos-Invisiveis-v2/05-PRD-E4-Aprovacao-Por-Consulta.md).

## PRD-16 — E5: delegated authorization

**Objective:** Agent autonomy within authorized limits. **Status:** Não iniciado; specification. **Pending and acceptance:** Implementation, verification and acceptance pending. See criteria and dependencies in the [specific PRD](AskHuman-PRDs-Pagamentos-Invisiveis-v2/06-PRD-E5-Autorizacao-Delegada.md).

## PRD-17 — E6: on-chain vault

**Objective:** Pre-funded budget with on-chain limits. **Status:** Não iniciado; specification. **Pending and acceptance:** Implementation, verification and acceptance pending. See criteria and dependencies in the [specific PRD](AskHuman-PRDs-Pagamentos-Invisiveis-v2/07-PRD-E6-Vault-Orcamento-Onchain.md).

## PRD-18 — E7: pilot and production

**Objective:** Security and operational release gates. **Status:** Não iniciado; specification. **Pending and acceptance:** Security, operational and acceptance gates pending. See criteria and dependencies in the [specific PRD](AskHuman-PRDs-Pagamentos-Invisiveis-v2/08-PRD-E7-Piloto-Producao.md).

## PRD-19 — Lançamento da interação gratuita

**Objetivo:** conectar pessoas externas e especialistas pelo fluxo gratuito já existente localmente, com MCP individual, canal WhatsApp e sessão M10, sem pagamento. Revisão contextual, avaliação automática de respostas e credenciamento formal adicional ficam posteriores ao primeiro lançamento.

**Escopo implementado e status técnico:** runtime/API/worker preservam cadastro/prova de canal, consentimento, cobrança desligada, disponibilidade, propriedade, convite/aceite, rascunho/YES, atribuição, prazos, follow-up, histórico e encerramento. Nova política `free-connection-unreviewed-1` informa ausência de revisão/avaliação e vincula conteúdo por digest; não gera pareceres fictícios. Catálogo público filtra especialistas WhatsApp gratuitos/consentidos e ferramentas financeiras não são descobertas. PRD-20 entrega a separação Neon/AWS; a nova composição foi verificada localmente com 85 testes/11 suítes, incluindo fluxo sintético completo sem registros financeiros.

**Pendências:** worker reativado em 17/11/2026 por pedido do usuário (canal hospedado ativo). API já publicada/verificada. Comprovar cadastro/consentimento de especialistas, M10/jornada reais sem computador pessoal, cota/capacidade e recuperação coordenada. Revisão/avaliação e credenciamento formal adicional continuam posteriores, sem execução/aceite inferidos; pagamentos pausados.

**Verificação, publicação e aceite:** API deployment 2 passou 33 checks hospedados e acesso com chave pessoal; fixtures escopadas removidas. Worker recriado/conectado passou readiness 200, política e lease único; amostra ociosa 87,82 MiB. O usuário optou por removê-lo após validação, portanto não há canal ativo. Sessão atualizada preservada privadamente com pin/pareamento verificados, sem segundo owner. Nenhum cadastro, M10/jornada com participantes ou nova aceitação; M1–M6 da mãe desmarcados. WORKLOG, “Publish and validate the free external runtime; remove AWS after user choice”.

**Evidência:** [PRD-19](Lancamento/PRD-Lancamento-Interacao-Gratuita.md), [PRD-20](Lancamento/PRD-Infraestrutura-Neon-AWS-M1-M2.md), [política](../../src/interactions/privacy.ts), [acesso público](../public-access.md) e WORKLOG, “Align the first free connection launch with the user's intended scope”.

## PRD-20 — Infraestrutura Neon/AWS e acesso público

**Objetivo:** executar o detalhamento M1/R6 e M2/R1–R2 do lançamento com Neon por padrão e AWS onde o runtime atual exige processo persistente, mantendo Baileys, orçamento sem desembolso e pagamentos desativados.

**Escopo implementado e status técnico:** PRD-20 v0.17 mantém Neon/AWS, roles/filas/isolamento e janela 09h–21h. M1/M2 e o recorte M3 anterior aceitos; dívidas M5.6–M5.8 preservadas. API M4 gratuita atual publicada/verificada no deployment 2, 33 checks hospedados e chave pessoal confirmada, sem aceite. Worker compatível recriado em Ohio, conectado/verificado e depois removido conforme escolha explícita do usuário, preservando sessão atualizada por backup cifrado/restaurado. Não há worker ativo; API permanece disponível.

**Estado atual M1:** concluído, aceito e publicado em 12/11/2026. STS passou sob `askhuman`/`us-east-2`; catálogo agregado retornou 122 skills; cliente MCP real descobriu oito ferramentas, buscou/carregou a skill oficial de autenticação e listou regiões incluindo `us-east-2`, sem erro. Configuração privada do Codex permaneceu idêntica por SHA-256; login expirado resolvido. Fonte `4129c1ff88fed03ee0ec7ec7f070f2a4d9f525ad` publicada em `origin/feat/free-runtime-launch`, SHA remoto idêntico conferido. Evidência: WORKLOG, “Repeat M1 AWS browser authentication” e “Accept and publish PRD-20 M1; start M2”.

**Estado atual M2:** preparação privada concluída e aceita em 12/11/2026 pelo pedido “feche m2 e faça o commit”, PRD-20 v0.6: projeto Neon Free `askhuman-interaction` em Ohio, desenvolvimento separado da branch principal vazia, migrador/API/worker distintos e migrations 001–029 sem seed. Produtor transacional sem socket/loops, dispatcher persistente preservado, pin de conta obrigatório, adapter de domínio compartilhado e contrato Fetch MCP com composição/pool restrito. Verificação final: 68 testes locais afetados e oito na Neon, com fixtures explícitas; regressão anterior de 129 testes registrada separadamente, sem somar sobreposições. Na entrega histórica de M2, Function/identidade pública não estavam implantadas/implementadas; a instalação posterior do worker AWS consta em M3 e a implementação local da identidade em M4 abaixo. Evidência: [runbook](../neon-interaction.md) e WORKLOG, “Implement PRD-20 M2 private Neon API/worker separation” e “Accept and commit PRD-20 M2”.

**Reativação — 17/11/2026:** por pedido explícito do usuário, stack `askhuman-m3-worker` recriada em Ohio com a imagem e a sessão validadas em 15/11; readiness 200, política sem revisão, um lease advisory, transferência temporária removida/revogada. Canal ativo na janela 09h–21h; sem especialista, consulta ou finança; M5.6–M5.8 e aceites continuam pendentes. WORKLOG, “Reactivate the WhatsApp worker on AWS”.

**Estado atual M3:** o recorte original de implementação/ensaio foi aceito em 15/11, mantendo dívida M5.6–M5.8. Nesta release, recursos em Ohio foram recriados após login especificamente aprovado e Free/ACTIVE/US$119,93 observados. Mesma conta conectada sem QR, readiness 200, política gratuita e lease único; memória ociosa 87,82 MiB/640 MiB, sem prova de carga. O usuário escolheu remover após validação: worker parado/desabilitado, zero conexões/leases, sessão atualizada cifrada/restaurada privadamente com 822 JSON/pin/pareamento válidos e sem segundo owner. Desmontagem e descarte verificados: instância terminada, disco, grupos, role e perfil ausentes; artefatos/credencial temporários removidos. Não há worker ativo, participante ou jornada real. WORKLOG, “Publish and validate the free external runtime; remove AWS after user choice”.

**Baseline hospedado M4 (anterior à revisão do primeiro lançamento):** implementado/publicado/verificado em interaction-dev, deployment 1 Node 24, migração 030/grants/operador privado em askhuman_interaction_dev. Credencial individual/proprietário estável, isolamento e ingresso HTTPS, body 16 KiB/5 s e limites SQL preparados; override das conexões padrão da Neon pela role API, com guarda de startup. Verificação: 35 testes locais/seis suítes e 103 checks hospedados, dois usuários SDK, Codex real/status, ciclo de credenciais, todas as superfícies cruzadas, não consumo de resposta, recusas HTTP e 30 sucessos/cinco 429 em 35 requisições. O entrypoint real não recebeu gates sintéticos; admissão/validade ausentes recusam operações do proprietário. Fixtures de banco removidas, sem envio/finança, antes da emissão/verificação da credencial do usuário em arquivo privado. TypeScript/lint/build passaram; consulta sem filtro retornou 196 logs INFO, sem truncamento/erro de severidade. Plano Free reconfirmado; cota exata indisponível na API Scale. Aceite explícito pendente; nenhuma publicação em main/produção ou reativação AWS. Evidência: [contrato/URL](../public-access.md), PRD-20 M4 e WORKLOG, “Publish and verify PRD-20 M4 on Neon development”.

**Fonte publicada atual M4:** política `free-connection-unreviewed-1`, sem gates posteriores de revisão/avaliação, ferramentas financeiras ausentes e catálogo WhatsApp gratuito/consentido. Deployment 2 completed/Node 24, mesma URL; 33 checks HTTPS/SDK passaram, fixtures removidas e chave original verificada. Worker da mesma fonte passou readiness/lease/política e foi removido após validação por escolha do usuário. Nenhum participante/consulta/envio real, aceite ou produção main. WORKLOG, “Publish and validate the free external runtime; remove AWS after user choice”. A fonte M2/M3/M4 e documentação estão publicadas no Git em `4aa34a6ab62b4ada03c6b8d2e4eeec6966fe64a0`; WORKLOG, “Publish pending free-runtime changes to the existing Git branch”.

**Pendências:** aceite M4; reativação do worker somente em nova etapa autorizada após o descarte solicitado. M5.6–M5.8 continuam exigindo M10/jornada com participantes autorizados, capacidade/cota/orçamento recorrente e recuperação coordenada de banco/sessão/eventos. Ensaios de canal/readiness/backup não quitam essas obrigações. Não há operação noturna ou cota garantida. M3 cadastro/consentimento e M6 da mãe mantêm critérios próprios; revisão/avaliação e credenciamento formal adicional são posteriores.

**Janela operacional escolhida — 12/11/2026:** usuário determinou 09h–21h diárias em America/Sao_Paulo. Implementados supervisor com encerramento/liberação noturna e nova aquisição diária, Function preguiçosa com recusa antes de SQL, limites de admissão (convites 20h30; perguntas/follow-ups 20h40) e cancelamento de trabalho não enviado de janela anterior. Os prazos de resposta não são pausados/reiniciados. A escolha do horário está aprovada; aceite da entrega/validação hospedada e milestones permanecem pendentes. AWS fica ligada à noite; sem novo recurso/deploy/upgrade. Evidência: [runbook AWS](../aws-worker.md) e WORKLOG, “Implement daily 09:00–21:00 interaction operating window”.

**Verificação, publicação e aceite:** M1 administrativo revalidado por CLI e cliente MCP SDK real e explicitamente aceito em 12/11/2026 pelo pedido de marcar concluído/push e seguir a M2. M2 privado aceito em 12/11/2026 com “feche m2 e faça o commit”; M1 e M2 têm nove caixas marcadas cada. M3 recebeu aceite limitado em 15/11 após o usuário transferir seu saldo original para M5.6–M5.8; M4/M5 e M1/M2 da mãe não receberam aceite. M1 publicado na branch, com recibo no WORKLOG, “Accept and publish PRD-20 M1; start M2”; M2 aceito no commit local conforme “Accept and commit PRD-20 M2” e agora incluído na fonte `4aa34a6` publicada na branch; isso não amplia o aceite nem autoriza nova operação. Orientação média e nova experiência preservadas.

**Evidência:** [PRD-20](Lancamento/PRD-Infraestrutura-Neon-AWS-M1-M2.md), [PRD-19](Lancamento/PRD-Lancamento-Interacao-Gratuita.md), [setup oficial](https://raw.githubusercontent.com/aws/agent-toolkit-for-aws/refs/heads/main/setup-instructions/setup.md), [MCP do Codex](https://developers.openai.com/codex/mcp) e WORKLOG, “Create hybrid launch PRD and configure AWS Agent Toolkit”.

## PRD-21 — Contas, conexão MCP self-service e portais

**Objetivo:** permitir que qualquer pessoa conecte o AskHuman ao Claude, ChatGPT, Claude Code, Codex ou outro cliente MCP sem operador; que especialistas se cadastrem na web e resolvam pendências, com credenciamento simplificado; e que o admin regule a rede e administre a base.

**Decisões do usuário (17/11/2026):** Better Auth próprio com OAuth 2.1 (DCR e CIMD); login Google e link mágico; ativação automática do especialista com revisão posterior; MCP, OAuth e portais na Vercel Hobby; janela 09h–21h só nas consultas. Substitui a decisão D-20-6 (token individual, não OAuth) e a hospedagem do MCP na Neon Function do PRD-20; evolui R2/R7 do PRD-19. As notas de mudança de escopo nos PRD-06/09/19/20 serão registradas quando a implementação correspondente ocorrer.

**Aceite (17/11/2026):** PRD v0.3 e M21.1 aprovados pelo usuário; D-E21-6 decidida como aprovação por critérios em M21.2–M21.6 (exceção explícita ao `.claude/CLAUDE.md` para esta etapa; M21.1, M21.7 e DoD continuam com confirmação); D-E21-7 manter e revisar o código antecipado. WORKLOG, “E21: PRD-21 and M21.1 approved”.

**Implementado:** PRD no formato da skill `prd-etapas` (etapa E21, milestones M21.1–M21.7, implementação delegada a um subagente por milestone). Reconhecimento M21.1 registrado (achados 1–18). Desvio: dependências Better Auth 1.7.15, `src/accounts/*`, `scripts/auth-schema.ts` e migration 031 escritos antes da aprovação do PRD, sem commit e sem execução em banco real (D-E21-7).

**M21.2 (17/11/2026):** contas Better Auth 1.7.15 (Google e link mágico de 10 min e uso único), migration 031, `ensureOwner`, roles `askhuman_portal`/`askhuman_admin_web`/`askhuman_account_operator` com verificação de privilégio no startup e CLI `admin:grant`/`admin:revoke`. Conferência do orquestrador: tsc, lint, build e 100 testes aprovados; 2 falhas anteriores de `public-access` reproduzidas no HEAD limpo e registradas como dívida do ambiente. Aprovado por critérios (D-E21-6). Ainda sem rota na Vercel (M21.7).

**M21.3 (17/11/2026):** servidor de autorização OAuth 2.1 (DCR, CIMD, PKCE S256, metadata RFC 8414/9728), página de consentimento EN/PT, exceção de Origin só para os endpoints OAuth servidor a servidor e módulo `public-mcp` que aceita JWT de acesso (emissor, audiência `/mcp`, `azp`, `typ at+jwt`, owner ativo) e chaves `ah_`, com 401 trazendo `resource_metadata`; janela aplicada só às consultas no endpoint novo (a Function Neon atual mantém o 503 até a M21.7). Conferência do orquestrador: 193 testes aprovados; aprovado por critérios. Abertas D-E21-9 (limites por IP do OAuth), D-E21-10 (endpoints de gestão de cliente) e D-E21-11 (grant types).

**M21.4 (17/11/2026):** portal `/app` em cinco páginas EN/PT (conexão para Claude, ChatGPT, Claude Code, Codex e genéricos; chaves `ah_` exibidas uma vez, máximo 5; apps conectados com revogação de tokens; atividade; desativação da conta), D-E21-9/10/11 implementadas. Conferência: 252/254 testes (só as 2 falhas anteriores) e QA de navegador sem problemas; aprovado por critérios. Propostas abertas D-E21-12 e D-E21-13.

**Status técnico:** Parcial; M21.5 a seguir. **Pendências:** M21.5–M21.7; decisões D-E21-12/13; papéis do banco hospedado reinstalados antes da M21.7; credenciais Google/Resend e DNS antes de M21.7; reativação do worker WhatsApp fora desta etapa. **Evidência:** [PRD-21](Lancamento/PRD-Contas-Conexao-MCP-Portais.md) e WORKLOG, “E21: PRD-21 accounts, MCP connection and portals (draft)”.

## Manutenção obrigatória

Aplicar a skill [askhuman-prd-governance](../../.claude/skills/askhuman-prd-governance/SKILL.md) para executar esta governança. Ela mantém o fluxo de atualização e inclui um verificador somente de leitura para inventário, IDs, seções detalhadas, UTF-8 e links locais. Executar da raiz do checkout:

```powershell
python .claude/skills/askhuman-prd-governance/scripts/check_prds.py --root .
```

O verificador não confirma implementação, aceite, links remotos ou validade das evidências; esses pontos exigem revisão. A criação da skill não altera o status dos oito PRDs específicos.

1. **Novo PRD:** na mesma tarefa em que criar ou adicionar um PRD, incluí-lo nesta visão geral e em uma seção detalhada. Atribuir ID estável, objetivo, escopo implementado, status, pendências, evidências e estado de aceite. Iniciar como `Não iniciado` somente quando não houver implementação prévia; registrar a origem quando documentar algo já existente.
2. **Mudança de escopo ou implementação:** atualizar este consolidado sempre que requisitos, entregas, verificações, bloqueios, aceite ou publicação de um PRD mudarem. Uma tarefa de implementação só termina com PRD específico, consolidado e WORKLOG coerentes.
3. **Confirmação:** registrar aceite explícito com data e alcance exato. Marcar somente itens autorizados no PRD específico; refletir esse alcance aqui sem transformar aceite parcial em conclusão integral.
4. **Renomeação, movimentação ou substituição:** atualizar caminhos e referências; preservar o ID. Se o PRD for substituído/arquivado, registrar o motivo e o sucessor, sem apagar seu histórico. Documentos operacionais e arquivos históricos não viram novos PRDs ativos automaticamente.
5. **Verificação:** listar os PRDs existentes, conferir cobertura de uma entrada por PRD específico, links locais, evidências, datas e ausência de contradição entre status/aceite. Ler arquivos ignorados também: `docs/PRDs` está sob regra local de ignore e isso não os exclui do inventário nem autoriza force-add/publicação.
6. **Registro:** atualizar a data desta revisão e o WORKLOG com documentos abertos, alterações, checks e limites. Evidência histórica não vira nova execução. Ausência de evidência deve aparecer como `não verificado`, nunca como sucesso presumido.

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
