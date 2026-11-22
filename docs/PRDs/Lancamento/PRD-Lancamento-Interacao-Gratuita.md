# PRD-19 — Lançamento da interação gratuita

**Fonte publicada no Git:** `origin/feat/free-runtime-launch`, commit `4aa34a6ab62b4ada03c6b8d2e4eeec6966fe64a0`, push e SHA remoto conferidos em 15/11/2026 por solicitação explícita do usuário. Inclui as fontes M2/M3/M4, política gratuita, testes, runbooks e PRDs atuais. Publicação da fonte não é aceite de milestone, promoção da main ou reativação AWS; API deployment 2 permanece e o worker foi removido após validação por escolha do usuário. WORKLOG, “Publish pending free-runtime changes to the existing Git branch”.

**Publicação na branch (11/11/2026):** especificação e preparação local publicadas em `origin/feat/free-runtime-launch`, fonte `e06761560e6c15c2c78ab07e5ee91ccb10a42f0d`, com SHA remoto conferido. Nova verificação local: TypeScript, lint, build completo, Compose e 69 testes passaram; sockets e revisão contextual sintéticos. Hospedagem e validação externa permanecem pendentes, assim como todos os aceites. Sem merge na main ou deploy de produção. Recibo: WORKLOG, “Publish pending changes on a new branch”.

| Campo | Valor |
| --- | --- |
| Produto | AskHuman |
| Versão | 0.23 |
| Data | 15/11/2026 (America/Sao_Paulo) |
| Responsável pelo aceite | Usuário, como responsável pelo produto |
| PRD mãe | [Registro geral de implementação](../PRD-Geral-Implementacao.md), entrada PRD-19 |
| Status | PRD-20 M3 aceito no recorte implementado/ensaiado; recursos removidos, dívidas reais em M5.6–M5.8 do filho; operação externa e M1–M6 da mãe sem aceite |

**Detalhamento de M1/M2:** [PRD-20 — Infraestrutura Neon/AWS e acesso público](PRD-Infraestrutura-Neon-AWS-M1-M2.md). Por determinação do usuário em 06/11/2026, Neon será usada nas capacidades compatíveis e AWS em `us-east-2` no que exige processo persistente, preservando Baileys. O Toolkit AWS no Codex é integração administrativa; não equivale a MCP público publicado ou aceite de M1/M2.

**Status técnico:** Parcial. API gratuita publicada/verificada em interaction-dev, deployment 2 completed/Node 24: 33 checks hospedados e chave pessoal válida; baseline 35/103 histórico. Worker compatível foi recriado, conectou ao WhatsApp da mesma conta sem QR, passou readiness 200 e lease único. O usuário então escolheu “Remover após a validação”: sessão atualizada preservada por backup cifrado, worker encerrado e infraestrutura descartada. API continua acessível; atendimento WhatsApp indisponível após remoção. Não há especialista cadastrado, consulta real ou jornada M6 verificada; aceites e dívidas operacionais continuam pendentes. WORKLOG, “Publish and validate the free external runtime; remove AWS after user choice”.

**Entrega atual:** API gratuita e identidade públicas no deployment 2 da Neon, com 33 checks hospedados e chave pessoal confirmados. Worker compatível foi recriado/conectado na AWS e passou readiness/política/lease; o usuário escolheu descartá-lo após validação. Sessão atualizada preservada privadamente com pin/pareamento verificados. Há API externa, mas não atendimento WhatsApp ativo; operação contínua, participantes/M10/jornada completa e aceite da mãe continuam pendentes. O aceite histórico limitado de M3 do filho e dívidas M5.6–M5.8 são preservados.

**Escopo vigente — primeiro lançamento:** conectar usuários e especialistas pelo fluxo gratuito já existente localmente. Por determinação do usuário em 15/11/2026, revisão contextual, avaliação automática das respostas e uma camada adicional de admissão formal ficam para etapas posteriores; pagamentos continuam fora. Cadastro/prova de canal, consentimento, preferência de cobrança desligada, disponibilidade, isolamento, convite/aceite, rascunho/confirmação pelo próprio especialista, prazos, histórico e encerramento permanecem. Não se fabrica parecer aprovado para dispensar uma camada: a política explícita é `free-connection-unreviewed-1`. M4/M5 deste PRD são posteriores e não bloqueiam M1/M2/M3/M6. Aceites anteriores não são ampliados. WORKLOG, “Align the first free connection launch with the user's intended scope”.

## 1. Objetivo e definição de lançamento

Permitir que uma pessoa externa conecte seu agente ao AskHuman e converse gratuitamente com um especialista cadastrado e participante, sem intervenção do desenvolvedor no banco ou no roteamento da consulta.

**Resultado observável:** obter credencial, conectar o cliente MCP, encontrar especialista gratuito disponível, criar investigação, enviar convite/pergunta, receber a resposta confirmada pelo especialista, fazer follow-up, recuperar histórico após reconexão e encerrar a consulta. Não exigir carteira, saldo, pagamento, revisor contextual ou avaliador de respostas. A confirmação YES é consentimento de envio do próprio autor; não certifica qualidade ou verdade factual.

## 2. Escopo e limites

Inclui MCP HTTPS individual, isolamento por proprietário, cadastro/prova de canal e participação gratuita conforme o fluxo local, consulta assíncrona, resposta confirmada, follow-up, histórico/feedback existente, encerramento e backend/canal persistentes. WhatsApp/Baileys é o canal escolhido; suporte a outros canais depende de evidência própria.

Fora do primeiro lançamento: pagamentos/carteiras/depósitos/liquidação/Pix, revisão contextual ou moderação de conteúdo, avaliação automática/validação de respostas, revisão formal de qualificações, anexos, Mini App e novo painel. Essas capacidades não são declaradas concluídas: ficam posteriores em M4/M5, PRD-05 e demais contratos responsáveis. Campos profissionais permanecem autodeclarados, sem promessa de credenciamento.

Preservar identidade privada do especialista conforme suas preferências, minimização orientada ao usuário, consentimento, autenticação, validação estrutural/tamanho, vínculos de conteúdo/destinatário, idempotência e prazos. A política sem revisão deve ser identificável no contexto MCP e nos recibos técnicos; nenhum recibo de conteúdo equivale a parecer de revisor.

## 3. Base existente e dependências

| Área | Base registrada | Falta para este lançamento |
| --- | --- | --- |
| Transporte/acesso | PRD-20 M4 publicado em desenvolvimento, credencial individual e isolamento verificados. | Publicar/verificar a composição do novo recorte junto ao worker. |
| Especialistas | Cadastro, prova de canal, CHARGE OFF, consentimento e STOP/START existentes. | Exercitar esse mesmo fluxo hospedado; sem nova revisão formal de qualificações. |
| Interação | PRD-07 M10 implementa convite/aceite, rascunho/YES, exclusividade, lembretes e prazos. | Provar o fluxo gratuito real externo e sua retomada. |
| Conteúdo | Perfil revisado legado e contratos futuros preservados; novo perfil explícito sem revisão implementado/verificado localmente. | Verificar política/coerência API-worker, sem parecer sintético ou alegação de anonimização/validade. |
| Operação | API Neon ativa; worker AWS reproduzível, removido após ensaio anterior. | Nova ativação/release autorizada e dívida integrada M5 do PRD-20. |

**Precedência:** esta revisão delimita o primeiro lançamento. Os controles de sessão/canal/identidade/consentimento dos PRDs 01/03/07/08 permanecem; a exigência de revisor do perfil legado e a validade do PRD-05 não são gates deste recorte. M4/M5 abaixo conservam os requisitos futuros sem implementação ou aceite presumidos. A exceção ao perfil revisado é registrada nos milestones responsáveis de PRD-07/08 e no WORKLOG.

## 4. Requisitos necessários

### R1 — MCP público

- Disponibilizar URL HTTPS estável, acessível fora da rede e do computador do desenvolvedor.
- Permitir inicialização, descoberta de tools e execução do fluxo gratuito no cliente documentado; responder a uma requisição HTTP não basta.
- Expor somente as superfícies necessárias, proteger rotas internas e aplicar validação de origem e limites de abuso compatíveis com o transporte. Definir os limites na implementação, sem inventar valores neste PRD.
- Preservar erros explícitos para serviço indisponível, acesso inválido e recurso não suportado; não aparentar sucesso nem trocar de canal silenciosamente.

### R2 — Acesso individual e isolamento

- Fornecer credencial própria, persistente e utilizável pelo cliente MCP suportado. Emissão e entrega podem começar simples, sem painel completo ou dependência de carteira.
- Vincular investigação, convite, consulta, histórico e feedback ao proprietário autenticado. Proteger também rotas HTTP equivalentes e chamadas legadas sem investigação, ou retirá-las do ingresso público.
- Impedir que outro usuário leia, consuma respostas, envie follow-up, compartilhe feedback ou encerre recursos alheios.
- Documentar obtenção, armazenamento, revogação e procedimento disponível em caso de perda da credencial. Não prometer recuperação de consultas que não estiver implementada e verificada.

### R3 — Cadastro, participação e ativação gratuita de especialistas

- Reutilizar cadastro e prova da identidade de canal; pré-cadastro na landing não ativa uma conta.
- Exigir participação/consentimento vigentes, canal habilitado, cobrança desligada por escolha do especialista e disponibilidade real; respeitar STOP/START, recusa e exclusividade.
- Aplicar os mesmos vínculos no catálogo e no despacho, sem alterar preferências nem expor identificadores de transporte/dados privados.
- Não exigir revisão formal de qualificações ou decisão administrativa adicional no primeiro lançamento. Apresentar campos profissionais como autodeclarados.
- Informar explicitamente ausência de especialista disponível, sem destinatário/canal alternativo silencioso.

### R4 — Revisão de privacidade para clientes externos — etapa posterior

**Fora do primeiro lançamento:** os requisitos abaixo descrevem o perfil revisado futuro; sua indisponibilidade não bloqueia o recorte gratuito definido acima.

- Resolver e documentar a integração entre runtime hospedado e revisor contextual no cliente suportado, com isolamento entre usuários e aprovação vinculada ao conteúdo/destino exatos.
- Preservar o contrato vigente: o agente do usuário inicia, coordena e encerra o revisor nativo independente; o backend não inicia modelos por conta própria. Topologia remota e mecanismos de coordenação ainda precisam ser definidos e implementados.
- Cliente sem capacidade necessária, revisor ausente, timeout, parecer inválido ou conteúdo bloqueado impedem o envio, inclusive gratuito. Não substituir revisão por aprovação sintética ou regex.
- Verificar pergunta inicial e follow-up, preservando os demais pontos de inspeção exigidos pelos contratos existentes.

### R5 — Camada de validade das respostas — etapa posterior

**Fora do primeiro lançamento:** os requisitos abaixo permanecem no PRD-05/M5 como evolução, sem gate automático na entrega inicial. Rascunhos não confirmados continuam privados por M10.

- Integrar o gate definido no PRD-05 entre a confirmação do especialista e a disponibilização da resposta ao agente, também nas consultas gratuitas.
- Preservar contratos de pergunta, resposta e baseline privado do agente exigidos pelo PRD-05. Rascunho não confirmado e resposta ainda não validada não podem vazar por leitura, histórico ou relatório.
- Tratar resposta válida, inválida e avaliação indisponível conforme a política versionada do PRD-05, com estados e motivos explícitos e sem liberar conteúdo por falha do avaliador.
- Permitir o tratamento de resposta não aceita dentro do prazo da rodada, sem prorrogação silenciosa ou duplicação.
- Validade significa relação com o pedido, não comprovação de verdade factual. Confirmação YES e feedback não substituem o gate.

### R6 — Backend, banco e canais persistentes

- Hospedar API, banco e workers necessários à interação, com configuração e migrações adequadas ao recorte gratuito e sem depender de terminal ou túnel temporário no computador do desenvolvedor.
- Manter o canal selecionado apto a receber aceite, resposta e confirmação, e a processar prazos, lembretes e encerramento segundo M10.
- Persistir investigações, consultas e respostas; reinício ou reconexão não podem duplicar convites, respostas ou follow-ups, misturar destinatários ou reiniciar prazos.
- Configurar consultas gratuitas sem exigir carteira, saldo, autorização financeira ou movimento de fundos. Não habilitar funcionalidades pagas para contornar dependências do runtime.
- Tornar falhas observáveis ao operador e ao agente com o mínimo de metadados, sem gravar credenciais ou conteúdo privado em logs de diagnóstico.

### R7 — Conexão, continuidade e encerramento

- Publicar obtenção de acesso, URL, cliente/canal e primeira consulta, declarando ausência de revisão/avaliação automática.
- Permitir descoberta de especialistas participantes, investigação, convite/aceite, pergunta, resposta confirmada, follow-up, histórico e feedback conforme o fluxo local.
- Preservar atribuição, reconexão, rascunho/YES, recusa, prazos, lembretes e encerramento. Liberação do especialista não exige intervenção no banco.
- Informar falta de especialista, worker/canal indisponível e operação fora do horário com erros explícitos. Texto de produto em inglês UTF-8.

## 5. Milestones, submilestones e critérios de aprovação

Cada milestone contém uma entrega funcional, submilestones executáveis, critérios observáveis e evidências próprias. Preservam-se os identificadores M1–M6 já atribuídos; M1.1, M1.2 e equivalentes são submilestones, seguindo a convenção dos PRDs existentes. Não são criadas macroetapas financeiras nem renumerados itens anteriores.

Todos os itens permanecem desmarcados até entrega, verificação e confirmação explícita do usuário. Código herdado não implica aceite desta integração. Ao entregar um item, registrar resultado e evidência em itálico junto à linha, mantendo a caixa desmarcada enquanto aguarda aceite. Uma falha ou cenário não executado deve permanecer explícito no milestone e no WORKLOG.

### M1 — Operação persistente da interação gratuita

**Reativação — 17/11/2026:** por pedido explícito do usuário, o worker WhatsApp foi recriado na AWS com a mesma imagem e sessão validadas em 15/11 e está ativo (readiness 200, lease único, política sem revisão). Isso devolve um canal hospedado a M1.2/M1.3, mas não comprova operação contínua, M10 real, retomada ou M6; nenhuma caixa marcada. PRD-20, “Reativação do worker — 17/11/2026”, e WORKLOG, “Reactivate the WhatsApp worker on AWS”.

**Ensaio e descarte atual — 15/11/2026:** nova API publicada e worker gratuito conectado/verificado no ambiente híbrido, sem computador pessoal no caminho de execução. O usuário escolheu descartar instância/disco após a validação; portanto, o ensaio não fornece operação contínua nem quita M1.2/M1.3/M1.4/M6 e dívidas M5 do filho. Sessão salva privadamente antes da remoção; nenhuma consulta real, marcação ou aceite novo. WORKLOG, “Publish and validate the free external runtime; remove AWS after user choice”.

**Recorte atual de M1 — 15/11/2026:** o fluxo gratuito da nova composição reutiliza o canal/M10 existente sem revisor ou avaliador. Os recibos locais agora usam a política explícita sem revisão, preservando consentimento/convite/YES/prazos. As notas abaixo de preparação/ensaio anteriores conservam a evidência da composição revisada antiga, não um pré-requisito novo. Publicação coordenada e operação real permanecem pendentes. WORKLOG, “Align the first free connection launch with the user's intended scope”.

**Aceite e dívida do filho — 15/11/2026:** usuário determinou marcar o concluído e fazer commit, deixando o saldo de M3 para M5. PRD-20 M3 encerrado/aceito no recorte implementado e ensaiado (oito caixas); M3.4 não foi declarado executado. Dívidas explícitas do filho: M5.6 fluxo M10 real; M5.7 carga/dimensão/consumo/cota; M5.8 recuperação coordenada, destinatário/deadlines e eventos sem computador do desenvolvedor. Permanecem obrigatórias para o fechamento integrado e não alteram gates/aceite de M1–M6 desta mãe. Sem infraestrutura ativa ou nova release. WORKLOG, “Accept M3 delivered scope and carry remaining obligations into M5”.

**Validação e descarte derivados — 13/11/2026:** PRD-20 M3 conectou a mesma conta renovada na AWS após abertura automática às 09:00:04; readiness 200, pin idêntico e lease único. Restart real recuperou saúde sem QR; parada liberou pool/lease/lock. Nenhuma consulta/envio/escrow. Backup cifrado pós-ensaio preservou 822 JSON localmente; stack, EC2, volumes e dependências removidos conforme escolha do usuário, sem worker ativo. M10/carga/cota e operação externa da mãe permanecem pendentes; nenhuma caixa marcada. WORKLOG, “Validate M3 scheduled AWS session and remove test infrastructure”.

**Renovação derivada — 13/11/2026:** usuário autorizou QR da mesma conta e remoção da EC2/volume após validação. Pareamento local connected, pin idêntico, nenhuma mensagem de teste; processo encerrado/lock removido antes de qualquer transferência. Autenticação AWS expirada impede continuidade até concluir login no navegador; nenhuma transferência ou exclusão nova foi executada. Validação hospedada e aceite continuam pendentes. WORKLOG, “Renew M3 same-account pairing and record teardown choice”.

**Entrega derivada AWS — 12/11/2026:** PRD-20 M3 provisionou a stack privada EC2/EBS/SSM em Ohio e instalou imagem/configuração do worker 09h–21h. A sessão existente autorizada foi restaurada, mas recusada pelo WhatsApp como revogada; readiness 503 e serviço parado/desabilitado, sem pool/lease residual. Restore de armazenamento cifrado validou 826 arquivos/conteúdo/permissões, sem comprovar canal/M10 ou restore de banco. Motivo da limitação: credencial de canal inválida, sem fallback ou re-pareamento automático. Novo pareamento da mesma conta aguarda resposta. Gates da mãe, operação externa disponível e aceite M1 continuam pendentes; nenhuma caixa marcada. Evidência: PRD-20 M3, [runbook](../../aws-worker.md) e WORKLOG, “Deploy M3 private AWS worker and verify storage recovery”.

**Preflight hospedado derivado — 12/11/2026:** continuidade M3 solicitada pelo usuário após o candidato 09h–21h. PRD-20 agora registra cfn-lint aprovado, segurança local delimitada, imagem empacotada/digest e inventário AWS inicial sem EC2/stack. Credencial expirou antes de confirmar o change set; implantação não executada e estado precisa ser descrito após renovar login. Seleção de sessão e uso faturável Neon ainda pendentes (API de consumo requer plano acima do Free; sem upgrade). M1 da mãe continua sem operação externa comprovada ou aceite. WORKLOG, “Advance M3 hosted preflight and package the reviewed release”.

**Mudança de escopo operacional — 12/11/2026:** o usuário escolheu funcionamento diário das 09h às 21h em America/Sao_Paulo. PRD-20 M3 implementa supervisor com liberação noturna de pool/lease/socket, gate de API/domínio antes de SQL e limites de novas admissões (convites 20h30; perguntas/follow-ups 20h40). Previsto antes: operação contínua sem janela; atual: baseline Neon 90/93 CU-h em 30/31 dias, mais drenagem/suspensão e demais ativações. Motivo: orçamento zero. Independência do computador do desenvolvedor e recuperação serão verificadas nesse horário; prazos originais não param nem reiniciam à noite. Escolha do horário aprovada, sem aceite da implementação ou marcação deste milestone. M1/M2 e gates da mãe permanecem pendentes de operação hospedada; nenhum deploy/recurso novo. Evidência: M3 do [PRD-20](PRD-Infraestrutura-Neon-AWS-M1-M2.md), [runbook](../../aws-worker.md) e WORKLOG, “Implement daily 09:00–21:00 interaction operating window”.

**Progresso derivado de M3 — 12/11/2026:** PRD-20 M3 entrega worker Baileys dedicado, role direta restrita, target Docker e candidato EC2/EBS/SSM em Ohio, com restart/perda real de lease verificados localmente e transporte sintético. Previsto: operação AWS independente; realizado: preparação local e inventário/plano/preços AWS por leitura. Sem provisionamento, transferência de sessão, release ou aceite novo; orçamento recorrente Neon (~180 CU-h/30 dias versus 100 Free) e capacidade/canal/restauração hospedados pendentes. Motivo e impacto preservados no M3 do PRD-20 e [runbook](../../aws-worker.md); critérios M1/R6 da mãe permanecem abertos. WORKLOG, “Prepare PRD-20 M3 dedicated AWS worker and release candidate”.

**Aceite do recorte derivado — 12/11/2026:** M2 privado do PRD-20 foi aceito pelo usuário com “feche m2 e faça o commit”. Esse aceite não conclui hospedagem/canal real nem marca este M1 da mãe. Evidência: WORKLOG, “Accept and commit PRD-20 M2”.

**Progresso derivado — 12/11/2026:** PRD-20 M1 administrativo aceito/publicado e M2 de preparação privada implementado: banco Neon de desenvolvimento isolado, roles distintas, migrations 028/029 adicionais e produtor API desacoplado de sockets/dispatch. Planejado: persistência/runtime e domínio comuns; realizado neste recorte: base privada/filas e verificação local/Neon, sem worker AWS ou Function implantados. Motivo das migrations: impedir claims/envio/revivência pela role API e permitir cancelamento restrito ao encerrar; critérios de hospedagem/canal real/aceite deste M1 preservados e pendentes. Evidência: WORKLOG, “Implement PRD-20 M2 private Neon API/worker separation”, e [runbook](../../neon-interaction.md).

**Objetivo:** executar backend, banco e canal fora do computador do desenvolvedor, preservando consultas e prazos. **Requisito:** R6.

**Diretriz atual — 06/11/2026:** previsto anteriormente: provisionamento OCI, ainda não realizado. Plano atual solicitado: Neon para dados/MCP/API compatíveis e AWS em `us-east-2` para Baileys/workers persistentes, detalhado no [PRD-20](PRD-Infraestrutura-Neon-AWS-M1-M2.md). Motivo: nova orientação expressa do usuário após a avaliação de hospedagem. Realizado nesta tarefa: especificação e configuração administrativa do Toolkit; nenhuma infraestrutura de produto criada. A estimativa AWS anterior era para Norte da Virgínia e precisa de recálculo em Ohio; zero desembolso e confirmação de créditos/validade permanecem exigidos antes de release. Histórico OCI, base local e aceites antigos são preservados. Critérios externos, publicação e aceite M1 continuam pendentes. WORKLOG, “Create hybrid launch PRD and configure AWS Agent Toolkit”.

**Avaliação da alternativa Neon — 06/11/2026:** o usuário pediu verificar substituição da VM OCI pela Neon. A documentação oficial confirma MCP/API em Neon Functions, inclusive Free; o MCP administrativo da Neon é uma capacidade distinta. O runtime Baileys atual exige credenciais duráveis, proprietário único, conexão e workers contínuos, enquanto Functions executa requisições/triggers e pode sofrer eviction, com cinco segundos para encerrar. A substituição integral exige adaptar transporte HTTP, persistência/coordenação e retomada; não foi implementada nem verificada. O exemplo WhatsApp da Neon usa Meta Cloud API e não comprova Baileys. O orçamento zero permanece: as cotas Free não demonstram operação contínua mensal do runtime atual. Planejado versus avaliado: OCI era o destino solicitado; Neon passa a alternativa tecnicamente documentada para MCP/API, sem trocar provedor/canal aprovado nem retirar os critérios externos. Fontes, cálculos e limites: [runbook](../../free-runtime.md#neon-functions-feasibility--2026-11-06) e WORKLOG, “Reassess complete OCI replacement with Neon Functions”. M1 continua sem aceite.

**Dependências:** definição do ambiente e do canal; não depende da evolução financeira. As escolhas necessárias pertencem a esta entrega, antes de sua publicação.

**Submilestones**

- [ ] **M1.1** — Identificar runtime, banco, migrações e workers necessários ao fluxo gratuito; registrar ambiente, canal e configuração escolhidos. *Preparação local: contêiner Linux persistente, PostgreSQL via conexão direta ao Neon (perfil Docker local opcional), migrações 001–027, API, workers inbox/outbox, sweep de convites, timers M10 e notices. WhatsApp/Baileys escolhido explicitamente pelo usuário em 05/11/2026; OCI foi solicitada pelo usuário como destino da VM nesta continuação; criação de conta pessoal, seleção da instância e provisionamento pendentes. [Procedimento](../../free-runtime.md). Aceite pendente.*
- [ ] **M1.2** — Preparar e hospedar API, banco e workers sem terminal pessoal ou túnel temporário do desenvolvedor, com pagamentos desabilitados. *Preparação implementada: target Docker `free-runtime`, Compose dedicado, migrador separado sem seed, preflight de schema, bloqueio de pagamentos, mount privado persistente e API somente em loopback. Build e execução local não equivalem a hospedagem. Provisionamento remoto, grants e release pendentes.*
- [ ] **M1.3** — Configurar o canal selecionado para processar convite, aceite, rascunho, confirmação, lembretes e encerramento sob M10. *Composição reutiliza o runtime real Baileys e os contratos M10, com readiness de conexão/workers e logs sanitizados; testes usam socket e pareceres sintéticos. Pareamento/conta na VM e exercício real do canal ainda não realizados; gate nativo permanece fechado sem revisor, cuja topologia externa pertence a M4.*
- [ ] **M1.4** — Verificar persistência e retomada após reinício, sem perda, duplicação, troca de destinatário ou reinício de prazo. *Testes locais com PostgreSQL real e processos de SO separados verificam retomada de convite, rascunho, confirmação idempotente, follow-up, atribuição, prazos, lembretes e expiração; sem registros financeiros. Socket/privacidade sintéticos não comprovam restauração das credenciais nem transporte real hospedado. Lock de arquivo remanescente de crash exige reconciliação operacional explícita; não há remoção/reenvio automático.*
- [ ] **M1.5** — Documentar início, parada, diagnóstico de indisponibilidade e configuração mínima, sem dados privados nos registros operacionais. *[Runbook](../../free-runtime.md) com configuração privada, conexão direta, schema/seed, sessão/namespace, inicialização, diagnóstico, restart, rollback e limites. Logs de requisição omitidos e falhas com códigos fixos; verificação local não substitui monitoramento, backups ou evidência operacional da futura VM. Aceite pendente.*

**Critérios de aprovação**

- [ ] O runtime identificado permanece apto a receber e processar eventos quando o computador do desenvolvedor está desligado.
- [ ] Reinício controlado preserva estado da consulta, atribuição e prazos, sem segundo envio indevido.
- [ ] O fluxo gratuito não exige carteira, saldo ou autorização financeira e não produz movimento de fundos.
- [ ] Falhas são identificáveis pelo procedimento documentado, sem exposição de credenciais ou conteúdo privado.

**Artefatos e evidências:** [Compose gratuito](../../../docker-compose.free.yml), [runtime](../../../src/runtime/free-server.ts), [configuração/schema](../../../src/runtime/free-config.ts), [runbook](../../free-runtime.md) e [testes de persistência](../../../test/free-runtime.integration.test.ts). Fonte e checks: WORKLOG, “Prepare PRD-19 M1 free WhatsApp runtime”. Ambiente local isolado; evidência externa continua pendente.

- [ ] **M1 aprovado** — submilestones e critérios atendidos com evidência e confirmação explícita do usuário.

**Status e aceite:** preparação local implementada; hospedagem, validação real externa e aceite pendentes. **Recorte executado — 05/11/2026:** planejado: hospedar e verificar operação externa; realizado nesta tarefa: preparar Docker/PostgreSQL/WhatsApp e verificar localmente, conforme orientação adicional do usuário, que informou ainda não possuir servidor e consultou OCI versus Neon. Motivo: destino remoto ainda não definido naquela preparação; recomendação combina VM para processo persistente e Neon para dados. Impacto: preservados todos os critérios externos e todas as caixas desmarcadas; a preparação não encerra M1. Evidência e limites: WORKLOG, “Prepare PRD-19 M1 free WhatsApp runtime”. O registro estrutural original de 04/11/2026 permanece no WORKLOG, “Restructure free-interaction launch milestones”.

**Destino autorizado — 05/11/2026:** o usuário solicitou provisionamento na OCI com criação de conta pessoal e participação dele quando necessária. OCI passa de recomendação a destino solicitado; conta, tenancy, região, configuração/custo da instância e implantação ainda não foram verificados nem criados. O cadastro oficial é `https://signup.oraclecloud.com/`; a documentação atual da Oracle informa que empresa é opcional. A tentativa de iniciar o trabalho não alcançou o formulário: o host de acesso ao navegador e o controle nativo do Windows estão indisponíveis nesta sessão, inclusive após recuperação. Foi solicitada a etapa/erro atual ao usuário. Sem contornar cadastro, verificação ou aceite contratual e sem afirmar criação de conta/VM. Evidência: WORKLOG, “Start OCI personal-account provisioning”. Autorização de provisionamento não é aceite de M1 nem aprovação de cobrança não especificada; critérios de implantação e canal real permanecem pendentes.

**Restrição de ingresso e orçamento — 05/11/2026:** após o usuário localizar o problema na etapa posterior à validação de e-mail, a inspeção independente do [JavaScript público atual do cadastro](https://signup.oraclecloud.com/static/js/main.85401fc3.chunk.js) identificou `restrictIndividualSignup`: no país de cobrança `BR`, sem modalidade paga e com programa `STANDARD`, o componente oculta `Individual`, seleciona `Corporate` e exige empresa. Essa evidência específica supera a orientação genérica anterior de empresa opcional para este recorte; não comprova toda a política comercial/backend nem impossibilidade de liberação manual pela Oracle. O usuário determinou **somente custo zero**. Nenhuma conta paga, alteração de país, exceção de programa ou dado empresarial fictício foi usada. Cadastro/VM gratuitos pessoais permanecem dependentes de esclarecimento/liberação oficial; não foi encontrado caminho alternativo oficial elegível comprovado. Solicitada autorização e e-mail de atendimento para perguntar ao chat oficial da Oracle como habilitar conta Individual/CPF gratuita, sem plano pago; nada foi enviado. Evidência sanitizada e limites: WORKLOG, “Diagnose Brazil personal Free Tier signup restriction”. M1 continua parcialmente implementado, sem implantação ou aceite.

**Limite da conclusão sobre cadastro — 05/11/2026:** o usuário informou que em 04/11 conseguiu ver Individual durante cadastro empresarial com Brasil. Novas requisições públicas aos dois hosts oficiais retornam o mesmo HTML e bundle da investigação anterior; o servidor informa `Last-Modified` do bundle em 04/11/2026 às 18h47 de Brasília. Esse metadado é compatível com alteração recente, mas não prova que essa versão introduziu a restrição. O predicado considera oferta selecionada, programa do link, oferta padrão e modalidade paga; o estado real da sessão de ontem/atual não foi inspecionado. Portanto, não há prova de proibição geral, permanente ou aplicada a todo brasileiro; a evidência é da condição presente no código atualmente servido. Comparação temporal/da oferta e confirmação oficial permanecem pendentes, com custo zero preservado. Evidência: WORKLOG, “Qualify OCI signup conclusion after prior-day comparison”.

**Preparação do atendimento — 05/11/2026:** o usuário autorizou expressamente enviar a pergunta ao suporte da Oracle e forneceu o e-mail a compartilhar, preservado fora deste registro. O formulário oficial foi aberto em sessão de navegador remota e preenchido com Brasil, o endereço autorizado e a opção de ajuda para cadastro. A Oracle exibe Termos de Uso/privacidade e informa que a transcrição será salva; solicitado o aceite específico antes de iniciar. Não houve clique de início nem pergunta enviada até este registro. Autorização de contato não equivale a conta/VM provisionada ou aceite M1. Evidência e resultado final: WORKLOG, “Prepare authorized OCI support chat”.

**Contato realizado — 05/11/2026:** após autorização expressa adicional dos termos/privacidade e da transcrição salva, foi iniciado o chat oficial com o e-mail autorizado. A pergunta sobre conta gratuita Individual/CPF no Brasil foi enviada e apareceu na conversa. O assistente digital respondeu genericamente e falhou ao receber a indicação de que não resolveu; foi solicitado encaminhamento, confirmado o ingresso de atendimento identificado como Rina e repetida a pergunta com identificação de assistência ao titular. A atendente informou que aparentemente não há mais contas individuais brasileiras para o trial. Essa é uma declaração recebida no atendimento, ainda sem data de vigência, política publicada ou alternativa gratuita comprovada. Foram solicitados esses esclarecimentos e um protocolo. Conta pessoal, VM, implantação e aceite M1 continuam pendentes, com orçamento zero preservado. Evidência e resultado: WORKLOG, “Send OCI signup inquiry and reach live support”.

**Resultado do atendimento — 05/11/2026:** Rina informou que o cadastro Individual/CPF para o trial no Brasil deixou de estar disponível, que o cliente precisa de CNPJ e que a mudança vale desde 04/11, sem indicar um link público de política. Forneceu referência do chat, preservada no recibo local ignorado, e informou que não envia transcrição por e-mail. A pergunta foi entregue e respondida; não houve liberação de cadastro pessoal ou criação de conta/VM. O resultado corrobora a hipótese de mudança recente como declaração de suporte, sem provar horário exato de rollout nem alterar os aceites técnicos anteriores. Prosseguir com pessoa jurídica/CNPJ ou outro provedor exige uma escolha adicional do usuário; orçamento permanece zero. Evidência: WORKLOG, “Send OCI signup inquiry and reach live support” e recibo sanitizado `output/oci-signup/support-summary.json`.

### M2 — MCP público e acesso isolado por usuário

**Revisão de escopo M2 — autoatendimento, 18/11/2026.** O primeiro acesso de R2 previa chave individual entregue por operador e permitia operar sem painel. A branch do [PRD-21](PRD-Contas-Conexao-MCP-Portais.md) liga o login ao painel `/app`, OAuth para clientes compatíveis e emissão e revogação de chaves individuais. Motivo: liberar conexão externa sem intervenção do operador. Impacto: isolamento por proprietário e controles de acesso do M2 continuam exigidos, e a janela 09h–21h se aplica às consultas no MCP novo. Publicação autorizada em 18/11 no domínio oficial. O Codex CLI chamou `get_service_status` em produção com chave individual. O worker atualizado retomou a sessão existente e a prontidão do canal. A jornada externa com participante, OAuth público, consumo e aceite ainda precisam de verificação. Evidência em [WORKLOG](../../../WORKLOG.md), “E21: authorized portal release and WhatsApp worker update”.

**Publicação parcial autorizada — 15/11/2026:** após pedido para disponibilizar externamente, API gratuita publicada no deployment 2, mesma URL/credencial individual. 33 checks hospedados exercitaram contexto/investigações/isolamento/credenciais sem revisor, avaliador, modelo ou finança. Previsto publicar o fluxo completo; realizado API e pacote do worker, com posterior login/ativação verificados e encerramento por escolha explícita de descarte após a validação. Canal e M6 reais não foram verificados ou aceitos. WORKLOG, “Publish and validate the free external runtime; remove AWS after user choice”.

**Recorte atual de M2 — 15/11/2026:** o ingresso baseline permanece como evidência histórica; a nova fonte publicada no deployment 2 retira gates de admissão formal/revisão/validade posteriores, sem alterar identidade, autorização, limites ou isolamento. Ferramentas financeiras não são anunciadas no novo perfil. Fonte agora publicada/verificada com 33 checks hospedados; 35/103 checks abaixo correspondem à release anterior. WORKLOG, “Align the first free connection launch with the user's intended scope”.

**Entrega derivada atual — 15/11/2026:** PRD-20 M4 implementa credencial individual (expiração/rotação/revogação com proprietário estável), operador/entrega privados, exclusão legada, ownership e limites SQL. Após “prossiga”, a continuação publicou a Function em interaction-dev, aplicou 030/grants e verificou 103 checks no HTTPS externo: dois usuários SDK, Codex real, initialize/discovery/get_service_status, ciclo de credenciais, acesso cruzado, gate fechado e limites. As conexões padrão da Neon são sobrescritas pela role API e recusadas no startup se divergirem. 35 testes locais/seis suítes e TypeScript/lint/build passaram. Fixtures hospedadas foram removidas sem consumo/envio/finança; credencial do usuário entregue e validada. Planejado ingresso público/isolado; realizado esse ingresso no ambiente de desenvolvimento, com ferramenta sem efeito enquanto os gates desta mãe impedem o fluxo gratuito real. M2.1/M2.3/M2.4 e a conexão/matriz externa M2.2/M2.5 têm evidência derivada, mas o escopo completo da mãe e seu aceite permanecem pendentes. Nenhuma caixa marcada. [Contrato/URL](../../public-access.md) e WORKLOG, “Publish and verify PRD-20 M4 on Neon development”.

**Aceite do recorte derivado — 12/11/2026:** preparação privada PRD-20 M2 aceita; o MCP público, identidade individual, abuso e implantação continuam pendentes neste M2 da mãe. Nenhuma caixa da mãe marcada. Evidência: WORKLOG, “Accept and commit PRD-20 M2”.

**Progresso derivado — 12/11/2026:** PRD-20 M2 entrega transporte Fetch e composição privada para Functions, com initialize/discovery/tool e PostgreSQL real verificados. A preparação mantém a exposição pública para PRD-20 M4, pois identidade individual, revogação e abuso não foram implementados neste recorte. Contrato público e critérios deste M2 preservados; nenhuma Function implantada, aceite ou milestone da mãe marcado. Evidência: WORKLOG, “Implement PRD-20 M2 private Neon API/worker separation”.

**Objetivo:** permitir conexão externa e proteger todos os recursos de cada proprietário. **Requisitos:** R1 e R2.

**Detalhamento — 06/11/2026:** o [PRD-20](PRD-Infraestrutura-Neon-AWS-M1-M2.md) especifica ingresso MCP/API na Neon, mecanismo individual a validar, autorização equivalente por HTTP, exclusão de legados sem vínculo, origem/limites e teste com dois usuários. Previsto: cliente/acesso/hospedagem ainda abertos; agora: direção de provedores definida pelo usuário, sem implementação pública entregue. A configuração do MCP administrativo AWS não altera as credenciais do produto. Critérios R1/R2 e aceite continuam pendentes. WORKLOG, “Create hybrid launch PRD and configure AWS Agent Toolkit”.

**Dependências:** M1 para verificação no ambiente hospedado; definição do cliente e do mecanismo de acesso nesta entrega. Desenvolvimento local dos controles pode ocorrer em paralelo a M1.

**Submilestones**

- [ ] **M2.1** — Definir e implementar emissão/entrega de credencial individual, persistência, revogação e procedimento em caso de perda, sem exigir painel ou carteira.
- [ ] **M2.2** — Disponibilizar a URL HTTPS estável e verificar inicialização e descoberta de ferramentas no cliente externo suportado.
- [ ] **M2.3** — Aplicar autorização de proprietário a investigações, convites, consultas, respostas, histórico e feedback, incluindo HTTP equivalente; proteger ou excluir do ingresso as chamadas legadas sem investigação.
- [ ] **M2.4** — Restringir rotas internas e implementar validação de origem e limites de abuso definidos para o transporte.
- [ ] **M2.5** — Verificar isolamento com dois usuários, reconexão pela mesma identidade e erros explícitos de acesso e indisponibilidade.

**Critérios de aprovação**

- [ ] Um cliente fora da rede do desenvolvedor inicializa o MCP e executa uma ferramenta permitida sob credencial própria.
- [ ] Um usuário não consegue ler, consumir respostas, enviar follow-up, compartilhar feedback ou encerrar recursos do outro, inclusive por rotas HTTP equivalentes.
- [ ] Credencial ausente, inválida ou revogada impede acesso; o procedimento de perda declara os limites reais de recuperação.
- [ ] Ingresso público não permite acesso a rotas internas; origem inválida e excesso sobre o limite configurado produzem recusas verificáveis.

**Artefatos e evidências exigidos:** instruções de acesso, configuração sanitizada do ingresso e resultados dos cenários de dois proprietários, revogação, reconexão e recusa de rotas/origens, vinculados à revisão do código no WORKLOG. Casos locais não substituem a conexão externa.

- [ ] **M2 aprovado** — submilestones e critérios atendidos com evidência e confirmação explícita do usuário.

**Status e aceite:** pendentes. **Registro estrutural — 04/11/2026:** R1/R2, antes agregados na tabela, passam a entregas e critérios individuais; motivo: correção solicitada pelo usuário. Evidência: revisão documental e WORKLOG, “Restructure free-interaction launch milestones”. Não houve implementação ou aceite.

### M3 — Cadastro, participação e ativação gratuita do especialista

**Objetivo:** reutilizar o cadastro/participação do canal para tornar disponível um especialista gratuito, sem nova camada de admissão formal. **Requisito:** R3. **Dependências:** contratos de identidade/consentimento e operação hospedada do canal.

- [ ] **M3.1** — Documentar cadastro voluntário, dados privados/públicos e o caráter autodeclarado do perfil, sem prometer verificação de qualificações.
- [ ] **M3.2** — Integrar cadastro e prova da identidade de canal, distinguindo pré-cadastro de conta ativa.
- [ ] **M3.3** — Persistir participação, preferências e revogação autenticadas; não exigir parecer administrativo adicional para o primeiro lançamento.
- [ ] **M3.4** — Permitir ativação gratuita com canal habilitado, consentimento vigente e cobrança desligada por escolha explícita.
- [ ] **M3.5** — Aplicar consentimento, modalidade gratuita, canal e disponibilidade no catálogo e no despacho.
- [ ] **M3.6** — Verificar indisponibilidade, recusa/STOP, exclusividade e ausência de especialista disponível.

**Critérios de aprovação**

- [ ] Um especialista real conclui cadastro, confirmação dos próprios dados, participação e ativação gratuita no canal hospedado.
- [ ] Pré-cadastro não vira conta ativa automaticamente; dados privados e preferências permanecem protegidos.
- [ ] Sem consentimento, com cobrança ligada, sessão ocupada ou STOP, não há nova consulta gratuita indevida.
- [ ] Catálogo e envio respeitam canal/destinatário e informam indisponibilidade sem alternativa silenciosa.

**Escopo revisto — 15/11/2026:** previsto anteriormente credenciamento/revisão formal de identidade e qualificações. Por orientação do usuário para reproduzir o fluxo local gratuito, realizado no novo recorte cadastro/prova de canal, consentimento e disponibilidade existentes, sem introduzir essa revisão. Revisão formal fica posterior; não foi implementada nem aceita. Evidência/impacto: WORKLOG, “Align the first free connection launch with the user's intended scope”. Critérios e IDs de M3 preservam rastreabilidade com o recorte revisto; nenhum checkbox marcado.

- [ ] **M3 aprovado** — critérios do recorte vigente verificados e aceite explícito do usuário.

**Status/aceite:** integração hospedada e aceite pendentes.

### M4 — Revisão de privacidade operacional para o cliente externo

**Etapa posterior — fora do primeiro lançamento:** preservar o contrato abaixo para futura implementação. A orientação de 15/11/2026 retira este milestone das dependências da primeira conexão gratuita; não o marca concluído ou aceito. O perfil revisado legado permanece disponível separadamente. WORKLOG, “Align the first free connection launch with the user's intended scope”.

**Objetivo:** viabilizar a revisão contextual obrigatória no trajeto entre cliente externo e runtime hospedado. **Requisito:** R4.

**Dependências:** M2/M3 para comprovar o envio autenticado a especialista elegível; contrato de privacidade do PRD-07. A topologia deve ser definida antes da integração, sem pressupor que a ponte local existente resolva o acesso remoto.

**Submilestones**

- [ ] **M4.1** — Definir e registrar cliente compatível, topologia remota e coordenação segura entre executor, revisor nativo e backend hospedado.
- [ ] **M4.2** — Implementar a coordenação preservando início, acompanhamento e encerramento do revisor pelo agente do usuário, sem o backend iniciar modelos.
- [ ] **M4.3** — Isolar pedidos/pareceres por usuário e vincular aprovação ao envelope exato, inclusive conteúdo e destino.
- [ ] **M4.4** — Integrar os pontos de inspeção exigidos, incluindo pergunta inicial e follow-up.
- [ ] **M4.5** — Verificar aprovação, bloqueio, timeout, parecer inválido, cliente incompatível e revisor ausente, sem fallback que libere envio.

**Critérios de aprovação**

- [ ] Um envelope aprovado no cliente externo permite o envio somente ao destinatário revisado.
- [ ] Conteúdo bloqueado, envelope alterado, timeout ou parecer inválido não produzem envio.
- [ ] Cliente sem capacidade necessária ou revisor ausente recebe indisponibilidade explícita; aprovação sintética e regex não substituem revisão contextual.
- [ ] Um usuário não recebe conteúdo ou parecer de outro; a evidência inclui pergunta inicial e follow-up.

**Artefatos e evidências exigidos:** decisão de topologia, contrato de coordenação, cenários de isolamento/vínculo e registro sanitizado de revisão nativa no cliente externo. Fixtures comprovam controles locais, não disponibilidade real do revisor; registrar essa distinção no WORKLOG.

- [ ] **M4 aprovado** — submilestones e critérios atendidos com evidência e confirmação explícita do usuário.

**Status e aceite:** pendentes. **Registro estrutural — 04/11/2026:** R4 foi detalhado em coordenação, isolamento e bloqueios verificáveis; motivo: correção solicitada pelo usuário. Evidência: revisão documental e WORKLOG, “Restructure free-interaction launch milestones”. A topologia segue em aberto, sem aceite funcional.

### M5 — Camada de validade integrada à resposta gratuita

**Etapa posterior — fora do primeiro lançamento:** avaliação automática do PRD-05 continua não implementada e sem aceite; não bloqueia o recorte inicial. A confirmação do próprio especialista e a proteção de rascunhos permanecem obrigatórias em M10. Mudança de escopo/evidência: WORKLOG, “Align the first free connection launch with the user's intended scope”.

**Objetivo:** liberar ao agente somente resposta confirmada e considerada válida pela política do PRD-05. **Requisito:** R5.

**Dependências:** implementação correspondente do PRD-05; contratos de rascunho, confirmação e prazo de M10. Desenvolvimento do gate pode avançar em paralelo; a prova do ciclo real exige M1–M4.

**Submilestones**

- [ ] **M5.1** — Implementar os contratos de pergunta/resposta e baseline privado previstos no PRD-05, mantendo o baseline oculto ao especialista.
- [ ] **M5.2** — Inserir o gate após a confirmação do especialista e antes da liberação da resposta gratuita.
- [ ] **M5.3** — Aplicar política versionada para resposta válida, inválida e avaliação indisponível, sem presumir verdade factual ou sucesso por falha do avaliador.
- [ ] **M5.4** — Proteger leitura, histórico e relatório contra rascunhos não confirmados e respostas ainda não validadas.
- [ ] **M5.5** — Tratar resposta não aceita dentro do prazo vigente e verificar repetição de eventos sem duplicação ou extensão silenciosa.

**Critérios de aprovação**

- [ ] Resposta confirmada e válida fica disponível com atribuição à pergunta correta, inclusive após reconexão.
- [ ] Resposta inválida, não confirmada ou com avaliação indisponível não aparece indevidamente na entrega, no histórico ou no relatório.
- [ ] Baseline permanece privado; decisão, motivo e indisponibilidade seguem o PRD-05 e não são substituídos por YES ou feedback.
- [ ] Repetição de eventos não produz entrega duplicada; tratamento de resposta não aceita respeita o prazo original de M10.

**Artefatos e evidências exigidos:** contratos/política e testes da implementação do PRD-05, resultados positivos/negativos em entrega/histórico/relatório e prova de integração gratuita, com fonte e ambiente no WORKLOG. Nenhuma avaliação foi executada por esta tarefa documental.

- [ ] **M5 aprovado** — submilestones e critérios atendidos com evidência e confirmação explícita do usuário.

**Status e aceite:** pendentes. **Registro estrutural — 04/11/2026:** a integração de R5 antes resumida em tabela foi detalhada sem alterar a precedência do PRD-05; motivo: correção solicitada pelo usuário. Evidência: revisão documental e WORKLOG, “Restructure free-interaction launch milestones”. Não há aceite herdado de confirmação/feedback.

### M6 — Integração, instruções e ensaio externo completo

**Objetivo:** provar a conexão gratuita usuário–agente–especialista fora do computador do desenvolvedor. **Dependências:** M1/M2/M3 integrados, canal ativo e participantes autorizados. M4/M5 são posteriores.

**Idioma da consulta — 20/11/2026 (M6.2/M6.3).** O catálogo passa a expor a preferência do perfil (inglês ou português do Brasil) definida em M21.5. O agente escreve pergunta, follow-up e feedback no idioma indicado. Os avisos, rótulos da pergunta estruturada, confirmações e lembretes usam o idioma fixado no convite e na chamada. As palavras de comando continuam conforme a instrução exibida. A consulta sintética com troca de preferência durante o convite verificou que ainda é possível responder e receber feedback no idioma original. Jornada externa, publicação e aceite seguem pendentes. Evidência no [WORKLOG](../../../WORKLOG.md#2026-11-20--specialist-interaction-language).

**Publicação do idioma da consulta — 20/11/2026.** MCP e worker foram atualizados. O Preview protegido e isolado verificou a preferência informada no catálogo e nas instruções do agente. A migração, as rotas em produção e a reconexão do worker também foram verificadas. A consulta hospedada com um especialista real e o aceite não foram exercitados. Evidência no [WORKLOG](../../../WORKLOG.md#2026-11-20--publish-specialist-interaction-language).

**Contrato local PRD-22 M22.1–M22.2 — 20/11/2026.** O plano anterior usava convite genérico, palavras de comando em inglês e ferramenta de follow-up. A revisão usa comandos do idioma da sessão, resumo de convite aprovado para exibição, `ask_expert` para novas mensagens do mesmo atendimento e `wait_for_answer` para espera limitada. O motivo é a fricção observada no primeiro ensaio real do MCP. A versão candidata 0.5.0 preserva consentimento, atribuição e prazos, e acrescenta checagem objetiva de contato sem mudar a política de revisão gratuita. Os critérios históricos continuam registrados. A validação externa, publicação e aceite do novo recorte estão pendentes. Evidência no [WORKLOG](../../../WORKLOG.md#2026-11-20--prd-22-m221-local-messaging-delivery) e no [ensaio sintético](../../../WORKLOG.md#2026-11-20--prd-22-synthetic-agent-behavior-rehearsal).

**Aceite do recorte de texto do PRD-22 — 21/11/2026.** O ensaio real, a publicação e o aceite do fluxo gratuito em pt-BR foram concluídos. O responsável também aceitou D-E22-23, que inclui endereços privados e dados bancários nas instruções e no aviso de privacidade. Os anexos foram adiados por D-E22-22. [Ensaio e publicação](../../../WORKLOG.md#2026-11-21--prd-22-real-whatsapp-rehearsal-and-production-release) [Aceite](../../../WORKLOG.md#2026-11-21--prd-22-closeout-accepted)

- [ ] **M6.1** — Publicar URL/acesso/cliente/canal e declarar a política sem revisão/avaliação/pagamentos.
- [ ] **M6.2** — Integrar descoberta, investigação, convite/aceite, pergunta, rascunho/confirmação e entrega atribuída.
- [ ] **M6.3** — Verificar follow-up, histórico, feedback existente, reconexão e encerramento pela mesma identidade.
- [ ] **M6.4** — Verificar recusa, exclusividade, expiração e dois lembretes M10, sem renovar prazos.
- [ ] **M6.5** — Executar com pessoa externa/especialista real; verificar isolamento, consentimento, ausência de especialista e zero movimentação financeira.
- [ ] **M6.6** — Consolidar fonte/ambiente/evidência/limites e apresentar critérios observados ao aceite explícito.

**Critérios de aprovação**

- [ ] Participante configura o cliente e conclui pergunta e follow-up gratuitos com resposta confirmada atribuída, sem acesso ao banco/processos pessoais.
- [ ] Reconexão recupera histórico/estado sem duplicação ou perda de resposta; encerramento libera o especialista.
- [ ] Recusa/expiração/lembretes/consentimento/isolamento têm evidência identificada; resultados sintéticos não são prova real.
- [ ] Nenhuma etapa exige revisor, avaliador, carteira, saldo ou pagamento; tampouco fabrica aprovação de conteúdo.

**Escopo revisto — 15/11/2026:** a jornada deixa de depender de M4/M5 e credenciamento formal. Preservados M10, controles de acesso/canal e necessidade de prova externa. Não houve nova autorização de participantes, publicação ou ativação AWS nesta revisão. Evidência: WORKLOG, “Align the first free connection launch with the user's intended scope”.

- [ ] **M6 aprovado** — critérios do recorte vigente verificados e aceite explícito do usuário.

**Status/aceite:** código do recorte em verificação local; release/worker/prova real/aceite pendentes.

### Resumo e sequência

| Milestone | Requisitos | Dependências | Situação |
| --- | --- | --- | --- |
| M1 — Operação persistente | R6 | Canal/runtime autorizado | Parcial; worker removido |
| M2 — MCP público/acesso | R1/R2 | M1 para fluxo completo | Baseline de ingresso verificado; nova política local |
| M3 — Cadastro/participação | R3 | Canal e consentimento | Integração hospedada pendente |
| M4 — Revisão contextual | R4 | Futura topologia revisada | Posterior; fora do primeiro lançamento |
| M5 — Validade automática | R5/PRD-05 | Futuro avaliador | Posterior; fora do primeiro lançamento |
| M6 — Jornada externa | R7 | M1/M2/M3 | Pendente de release/canal/prova real |

Primeiro lançamento: M1/M2/M3 → M6. Os IDs futuros não foram reutilizados ou marcados como concluídos.

## 6. Roteiro de conclusão

1. Identificar fonte, ambiente, URL, cliente, política e canal; obter autorização de participantes e ativar cadastro/participação gratuita conforme o fluxo existente.
2. Pessoa externa obtém credencial e conecta o MCP, sem banco ou servidor pessoal.
3. Agente descobre especialista participante disponível, cria/ativa investigação e prepara a pergunta que o usuário escolheu compartilhar.
4. Especialista recebe convite, aceita e recebe a pergunta gratuita; não há revisor contextual ou pagamento.
5. Especialista responde, revisa seu próprio rascunho e confirma YES. Resposta confirmada é entregue sem avaliação automática; rascunho não confirmado permanece privado.
6. Usuário/agente recebe a resposta atribuída, faz follow-up, consulta histórico/feedback e reconecta sob a mesma identidade.
7. Encerramento libera o especialista; verificar recusa, STOP, expiração e lembretes sem reset de prazos.
8. Segundo proprietário não acessa/consome/altera recursos alheios. Verificar ausência de especialista e pagamentos, preservando os controles existentes.

**Critério final:** conversa gratuita externa concluída sem reparo manual de dados/roteamento, com evidência sanitizada e alcance explícito. Cadastro e suporte operacionais são permitidos; mocks não comprovam participantes reais. Revisão/validação futuras não são requisitos deste aceite.

## 7. Definição de concluído

- [ ] M1/M2/M3/M6 do recorte vigente verificados e explicitamente aceitos; M4/M5 posteriores identificados sem falsa conclusão.
- [ ] Pessoa externa conversa e faz follow-up com especialista real no cliente/canal declarados, sem intervenção indevida do desenvolvedor.
- [ ] Isolamento, consentimento, atribuição, rascunho/confirmação, prazos, retomada e encerramento funcionam conjuntamente.
- [ ] Nenhum revisor contextual, avaliador automático ou operação financeira é exigido no fluxo inicial; não há parecer fictício de aprovação.
- [ ] Instruções e operação refletem a versão publicada; testes/evidências/limites registrados sem segredos ou dados privados.
- [ ] PRD-19/20, registro geral e WORKLOG distinguem código local, publicação, prova real e aceite.
- [ ] Encerramento confirmado explicitamente pelo usuário com alcance e data. Aceite pendente.

## 8. Decisões de implementação ainda abertas

- Release coordenada de API/worker do recorte sem revisão, preservando conta e sessão, com orçamento/cotas e autorização específicos; AWS somente us-east-2, sem upgrade.
- Cadastro/participação hospedados e ensaio com pessoas autorizadas; a credencial/cliente Codex do baseline já têm prova própria.
- Encerramento da dívida operacional/integrada M5 do PRD-20 e aceite do novo recorte.
- Revisão contextual, credenciamento formal e validade automática permanecem posteriores; não são decisões bloqueantes deste primeiro lançamento.

## 9. Riscos e tratamento

| Risco | Tratamento |
| --- | --- |
| Confundir ingresso/status com conversa funcionando. | M1/M3/M6 exigem worker/canal/participantes reais. |
| Apresentar conteúdo como revisado ou resposta como validada. | Política/instruções/recibos explícitos; confirmação do autor não é avaliação automática. |
| Expor dados privados ou desrespeitar participação/preferências. | Autenticação/owner, identidade privada, consentimento, CHARGE OFF, STOP e vínculos de canal preservados. |
| Teste sintético virar prova externa/aceite. | Separar fonte/ambiente/execução e manter caixas sem confirmação desmarcadas. |
| Misturar políticas na API e worker. | Mesmo perfil explícito e recibo de conteúdo vinculados; versões divergentes recusam convite/envio em vez de fabricar revisão. |

## 10. Evidência e governança

Base: esclarecimento e pedido do usuário em 2026-11-04; [registro geral](../PRD-Geral-Implementacao.md); [guia de interação](../../expert-agent-interaction.md); [operação WhatsApp](../../whatsapp-operations.md); [cadastro da landing](../../expert-landing.md); [MCP HTTP](../../../src/mcp/http.ts); [acesso às investigações](../../../src/interactions/access.ts).

Foram abertos AGENTS.md, .claude/CLAUDE.md, WORKLOG.md, registro geral e PRDs/guias pertinentes, e inspecionada .claude/skills com as skills de governança, pós-alteração e prd-etapas, incluindo os modelos de PRD de etapa e WORKLOG. PRD.md na raiz está ausente. Evidências e limites estão no [WORKLOG](../../../WORKLOG.md), entradas “Create free-interaction launch PRD” e “Restructure free-interaction launch milestones”. A estrutura segue o modelo de etapa com os identificadores M1–M6 preservados pela convenção local; a revisão documental não conclui implementação, teste externo, publicação nem aceite.
