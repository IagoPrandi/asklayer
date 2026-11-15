# PRD-19 — Lançamento da interação gratuita

**Publicação na branch (11/11/2026):** especificação e preparação local publicadas em `origin/feat/free-runtime-launch`, fonte `e06761560e6c15c2c78ab07e5ee91ccb10a42f0d`, com SHA remoto conferido. Nova verificação local: TypeScript, lint, build completo, Compose e 69 testes passaram; sockets e revisão contextual sintéticos. Hospedagem e validação externa permanecem pendentes, assim como todos os aceites. Sem merge na main ou deploy de produção. Recibo: WORKLOG, “Publish pending changes on a new branch”.

| Campo | Valor |
| --- | --- |
| Produto | AskHuman |
| Versão | 0.18 |
| Data | 15/11/2026 (America/Sao_Paulo) |
| Responsável pelo aceite | Usuário, como responsável pelo produto |
| PRD mãe | [Registro geral de implementação](../PRD-Geral-Implementacao.md), entrada PRD-19 |
| Status | PRD-20 M3 aceito no recorte implementado/ensaiado; recursos removidos, dívidas reais em M5.6–M5.8 do filho; operação externa e M1–M6 da mãe sem aceite |

**Detalhamento de M1/M2:** [PRD-20 — Infraestrutura Neon/AWS e acesso público](PRD-Infraestrutura-Neon-AWS-M1-M2.md). Por determinação do usuário em 06/11/2026, Neon será usada nas capacidades compatíveis e AWS em `us-east-2` no que exige processo persistente, preservando Baileys. O Toolkit AWS no Codex é integração administrativa; não equivale a MCP público publicado ou aceite de M1/M2.

**Status técnico:** Parcial — runtime gratuito e infraestrutura privada reproduzíveis; conexão AWS, abertura 09h, restart e backup de sessão verificados, com recursos de ensaio removidos por escolha do usuário. Integração pública e fluxo externo completo pendentes.

**Entrega atual:** runtime gratuito e infraestrutura privada reproduzíveis, com mesma conta renovada, abertura 09h, restart/lease e backup de sessão reais verificados na AWS; ambiente de ensaio removido por escolha do usuário. Em 15/11, M3 do PRD-20 foi aceito nesse recorte, transferindo o saldo original para M5.6–M5.8 do filho. Isso não comprova jornada externa completa, eventos com computador do desenvolvedor desligado ou aceite desta mãe; não há worker ativo ou novo release autorizado.

## 1. Objetivo e definição de lançamento

Permitir que uma pessoa externa conecte seu agente ao AskHuman e complete uma interação gratuita com um especialista aprovado, sem intervenção do desenvolvedor no banco, nos processos ou no roteamento da consulta.

Lançamento significa disponibilizar a interação **usuário ↔ agente ↔ especialista**. Pagamentos são uma etapa posterior. Melhorias podem ser entregues ao longo do uso; não é necessário concluir toda a visão futura do produto para disponibilizar este fluxo.

**Resultado observável:** o usuário obtém acesso, conecta um cliente MCP suportado, encontra um especialista elegível, envia uma pergunta aprovada pela revisão de privacidade, recebe uma resposta confirmada pelo especialista e aprovada pela camada de validade, faz um follow-up e encerra a consulta. Pode retomar a consulta após desconectar o cliente.

## 2. Escopo e limites

Inclui MCP público, acesso individual e isolamento, cadastro e validação de especialistas, ativação gratuita, revisão de privacidade para clientes externos, validação de respostas, backend/canais persistentes e instruções de conexão e continuidade.

O lançamento deve funcionar em ao menos um cliente MCP externo e um canal real de especialistas, documentados e verificados. Telegram e/ou WhatsApp podem compor esse recorte; anunciar suporte somente às combinações comprovadas. Não exigir os dois canais simultaneamente para concluir a primeira disponibilização.

Ficam fora desta etapa: cobrança, carteira, depósitos, liquidação, saque, Pix, patrocínio de taxas, autonomia financeira, vault, bônus financeiros, múltiplos especialistas por rodada, Mini App, painel completo e anexos. A pausa da evolução financeira e o arquivamento do Mini App são preservados. Notas de qualidade/originalidade mantêm seu escopo no PRD-05; este PRD não as transforma em requisitos adicionais de lançamento nem as declara concluídas.

## 3. Base existente e dependências

| Área | Base registrada | Falta para este lançamento |
| --- | --- | --- |
| Transporte e acesso | MCP stdio e HTTP local; capability de proprietário nas investigações. | Endpoint público autenticado, credencial individual utilizável pelo cliente e autorização de todas as operações expostas. |
| Especialistas | Pré-cadastro na landing e cadastros privados nos canais. | Admissão com critérios/evidências, aprovação efetiva e elegibilidade gratuita no catálogo e no despacho. |
| Interação | PRD-07 M10 implementado e verificado localmente: convite, aceite, rascunho, confirmação, exclusividade e prazos. | Verificação desse contrato no ambiente externo e aceite do recorte gratuito. Aceites anteriores não concluem a revisão M10. |
| Privacidade | Gate contextual e ponte local com revisor nativo coordenado pelo agente do usuário. | Integração operacional no cliente externo suportado; ponte loopback não equivale a serviço remoto disponível. |
| Validação de resposta | PRD-05 especificado, sem implementação registrada. | Implementar e integrar o gate de validade antes da entrega, inclusive gratuita. |
| Operação | API, banco, workers e integrações locais; publicação da landing registrada. | Runtime persistente da interação, independente do computador do desenvolvedor; landing publicada não publica o backend. |

**Precedência:** este documento consolida os requisitos de disponibilização e não substitui contratos de domínio. A sessão segue o [PRD-07](../PRD-Melhoria-Interacao-Especialista-Agente.md), especialmente M10; validade segue o [PRD-05](../PRD-MVP-Avaliacao-de-Respostas.md); identidade pública/privada segue o [PRD-03](../PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md); cadastro, captura e canais preservam os [PRD-01](../PRD-MVP-Hackathon-Telegram.md), [PRD-06](../PRD-Landing-Pre-Cadastro-Especialistas.md) e [PRD-08](../PRD-MVP-Integracao-WhatsApp.md). Controles de consentimento, retenção/exclusão e operação já exigidos nesses documentos permanecem aplicáveis; não se presume sua conclusão. Alterações desses contratos devem ser registradas no PRD responsável e no registro geral, sem reutilizar aceites históricos.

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

### R3 — Cadastro, validação e ativação de especialistas

- Permitir concluir cadastro com identidade de canal comprovada e dados privados preservados. Pré-cadastro da landing não ativa automaticamente uma conta de especialista.
- Definir e executar critérios de validação de identidade e qualificações, registrando decisão de admissão e evidência mínima com acesso restrito. A revisão pode ser operacional/manual; não exige construir um motor automático de credenciamento.
- Somente especialista aprovado, com canal habilitado, consentimento vigente, cobrança desligada e disponibilidade real pode receber novas consultas deste lançamento. Não alterar silenciosamente as preferências de quem já está cadastrado.
- Aplicar elegibilidade no servidor, no catálogo e no envio. Não expor documentos, contato privado ou IDs de transporte para demonstrar aprovação.
- Preservar recusa, indisponibilidade, saída/STOP e exclusividade de sessão. Ausência de especialista elegível deve ser informada explicitamente ao agente.

### R4 — Revisão de privacidade para clientes externos

- Resolver e documentar a integração entre runtime hospedado e revisor contextual no cliente suportado, com isolamento entre usuários e aprovação vinculada ao conteúdo/destino exatos.
- Preservar o contrato vigente: o agente do usuário inicia, coordena e encerra o revisor nativo independente; o backend não inicia modelos por conta própria. Topologia remota e mecanismos de coordenação ainda precisam ser definidos e implementados.
- Cliente sem capacidade necessária, revisor ausente, timeout, parecer inválido ou conteúdo bloqueado impedem o envio, inclusive gratuito. Não substituir revisão por aprovação sintética ou regex.
- Verificar pergunta inicial e follow-up, preservando os demais pontos de inspeção exigidos pelos contratos existentes.

### R5 — Camada de validade das respostas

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

- Publicar instruções de obtenção de acesso, URL, configuração do cliente suportado, pré-requisitos do revisor e primeira consulta.
- Permitir descobrir especialistas elegíveis, acompanhar estado da sessão, recuperar resposta liberada, consultar histórico e continuar uma investigação após desconexão.
- Preservar atribuição pergunta/resposta, follow-up, encerramento pelo solicitante, recusa e expiração. O especialista deixa de ficar ocupado quando o contrato determina, sem intervenção no banco.
- Mostrar próximos passos em indisponibilidade, falta de especialista e bloqueio de privacidade/validação. Todo texto novo de produto deve ser UTF-8 em inglês, conforme as instruções do projeto.

## 5. Milestones, submilestones e critérios de aprovação

Cada milestone contém uma entrega funcional, submilestones executáveis, critérios observáveis e evidências próprias. Preservam-se os identificadores M1–M6 já atribuídos; M1.1, M1.2 e equivalentes são submilestones, seguindo a convenção dos PRDs existentes. Não são criadas macroetapas financeiras nem renumerados itens anteriores.

Todos os itens permanecem desmarcados até entrega, verificação e confirmação explícita do usuário. Código herdado não implica aceite desta integração. Ao entregar um item, registrar resultado e evidência em itálico junto à linha, mantendo a caixa desmarcada enquanto aguarda aceite. Uma falha ou cenário não executado deve permanecer explícito no milestone e no WORKLOG.

### M1 — Operação persistente da interação gratuita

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

### M3 — Cadastro, validação e ativação gratuita do especialista

**Objetivo:** tornar um especialista aprovado elegível e disponível para perguntas gratuitas. **Requisito:** R3.

**Dependências:** contratos de cadastro, identidade e consentimento dos PRDs 01/03/06/08; M1 para comprovar operação no canal hospedado. A definição dos critérios e os controles de admissão podem avançar em paralelo a M1/M2.

**Submilestones**

- [ ] **M3.1** — Definir critérios de identidade e qualificações, evidências mínimas, responsável pela revisão e registro restrito da decisão de admissão.
- [ ] **M3.2** — Integrar cadastro e prova da identidade de canal, preservando os dados privados e a distinção entre pré-cadastro e conta ativa.
- [ ] **M3.3** — Registrar aprovação ou recusa e fazer o servidor respeitar essa decisão na elegibilidade; revisão manual permanece permitida.
- [ ] **M3.4** — Permitir ativação gratuita com canal habilitado, consentimento vigente e cobrança desligada por escolha explícita, preservando preferências existentes.
- [ ] **M3.5** — Aplicar aprovação, consentimento, modalidade gratuita e disponibilidade tanto no catálogo quanto no despacho de novas consultas.
- [ ] **M3.6** — Verificar indisponibilidade, recusa/STOP e exclusividade de sessão, incluindo ausência de qualquer especialista elegível.

**Critérios de aprovação**

- [ ] Um especialista real percorre cadastro, revisão, aprovação e ativação gratuita no canal incluído, com evidência protegida da decisão.
- [ ] Pré-cadastrado, pendente ou reprovado não recebe consulta por ser indevidamente tratado como aprovado.
- [ ] Ausência de consentimento, cobrança ligada ou sessão ocupada impede nova consulta gratuita indevida.
- [ ] Recusa/saída é respeitada; catálogo e envio não expõem documentos, contato privado ou IDs de transporte.
- [ ] Falta de especialista elegível retorna estado explícito ao agente, sem escolher destinatário ou canal alternativo silenciosamente.

**Artefatos e evidências exigidos:** critérios e procedimento de admissão, registro mínimo de decisão e cenários positivos/negativos da elegibilidade. A prova real deve identificar ambiente e resultado sem publicar documentos pessoais; registrar somente a referência protegida no WORKLOG.

- [ ] **M3 aprovado** — submilestones e critérios atendidos com evidência e confirmação explícita do usuário.

**Status e aceite:** pendentes. **Registro estrutural — 04/11/2026:** o resumo de especialista elegível foi desdobrado sob R3; motivo: correção solicitada pelo usuário. Evidência: revisão documental e WORKLOG, “Restructure free-interaction launch milestones”. Cadastro prévio não foi convertido em aceite de admissão.

### M4 — Revisão de privacidade operacional para o cliente externo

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

**Objetivo:** comprovar que uma pessoa externa usa o fluxo gratuito sem reparo manual da consulta pelo desenvolvedor. **Requisito:** R7 e integração R1–R6.

**Dependências:** entregas M1–M5 integradas; participante externo e especialista real admitido, em ambiente e execução especificamente autorizados.

**Submilestones**

- [ ] **M6.1** — Publicar instruções de acesso, URL, configuração do cliente, requisitos do revisor e primeira consulta, com as combinações de cliente/canal realmente suportadas.
- [ ] **M6.2** — Integrar descoberta, investigação, convite/aceite, pergunta, rascunho/confirmação, validade e entrega atribuída, sem exigir recursos financeiros.
- [ ] **M6.3** — Verificar follow-up, histórico, desconexão/reconexão e encerramento pelo solicitante sob a mesma identidade.
- [ ] **M6.4** — Verificar recusa, exclusividade, expiração e os dois lembretes M10 no canal incluído, sem renovar prazos por reconexão.
- [ ] **M6.5** — Executar o roteiro da seção 6 com pessoa externa e especialista real; comprovar os bloqueios de propriedade, privacidade e validade e o estado sem especialista elegível.
- [ ] **M6.6** — Consolidar resultados, revisão do código/ambiente, limitações e regressões afetadas; atualizar o registro geral e apresentar o encerramento para aceite explícito.

**Critérios de aprovação**

- [ ] O participante configura o cliente pelas instruções e conclui consulta e follow-up gratuitos com resposta válida atribuída, sem acesso ao banco ou processos pessoais do desenvolvedor.
- [ ] Após reconexão, o agente recupera histórico e estado sem perder resposta consumida ou duplicar consulta; encerramento libera o especialista conforme M10.
- [ ] Recusa, expiração, lembretes e bloqueios têm evidência com resultado explícito; cenários não executados não são relatados como aprovados.
- [ ] Os controles de M1–M5 funcionam em conjunto; nenhum pagamento, envio indevido ou acesso cruzado ocorre.
- [ ] Regressões apropriadas às mudanças têm resultados registrados; código, ambiente, cliente e canal verificados são identificados e a definição de concluído da seção 7 é apresentada ao usuário.

**Artefatos e evidências exigidos:** instruções verificadas pelo participante, relatório sanitizado da jornada externa e dos cenários negativos, resultados dos testes afetados e referências no WORKLOG. Mocks não substituem a prova externa; publicação do ambiente e execução real precisam de autorização própria.

- [ ] **M6 aprovado** — submilestones e critérios atendidos com evidência e confirmação explícita do usuário.

**Status e aceite:** pendentes. **Registro estrutural — 04/11/2026:** onboarding e ensaio antes agregados foram desdobrados sob R7, preservando o roteiro e a conclusão original; motivo: correção solicitada pelo usuário. Evidência: revisão documental e WORKLOG, “Restructure free-interaction launch milestones”. Nenhum ensaio foi executado ou aceito.

### Resumo e sequência

| Milestone | Requisitos | Dependências para verificação integrada | Situação |
| --- | --- | --- | --- |
| M1 — Operação persistente | R6 | Definir ambiente/canal | Pendente |
| M2 — MCP público e acesso | R1/R2 | M1; cliente e credencial definidos | Pendente |
| M3 — Especialista elegível | R3 | M1 para prova hospedada; contratos de cadastro/consentimento | Pendente |
| M4 — Privacidade operacional | R4 | M2/M3; topologia de revisão definida | Pendente |
| M5 — Resposta validada | R5 | PRD-05 e M10; M1–M4 para prova real | Pendente |
| M6 — Jornada externa completa | R7 e R1–R6 | M1–M5 integrados | Pendente |

O desenvolvimento de blocos independentes pode ocorrer em paralelo. A ordem das provas deve respeitar as dependências acima. Nenhuma estimativa, autorização de publicação ou aprovação de milestone é presumida.

## 6. Roteiro de conclusão

1. Declarar versão do código, ambiente, URL, cliente MCP e canal suportados; admitir o especialista e fornecer acesso ao participante pelo procedimento documentado.
2. Uma pessoa externa conecta seu agente seguindo as instruções, sem acesso ao banco ou execução de processos na máquina do desenvolvedor.
3. O agente descobre o especialista aprovado e disponível, cria a investigação e prepara uma pergunta gratuita sob a credencial do usuário.
4. A revisão contextual aprova o envelope exato; o especialista recebe convite, aceita e recebe a pergunta conforme o contrato do canal. Nenhum pagamento é solicitado.
5. O especialista escreve um rascunho, pode revisá-lo e confirma o envio. O gate de validade decide antes de qualquer entrega ao agente.
6. O agente obtém a resposta válida com atribuição, envia follow-up submetido aos mesmos gates e recebe a resposta correspondente.
7. O usuário desconecta e reconecta o cliente; o agente recupera histórico/estado sob a mesma identidade, sem nova consulta duplicada nem perda de resposta já consumida.
8. O solicitante encerra a coleta; a sessão fecha e libera o especialista. Verificar também recusa, expiração e lembretes M10 em cenários separados no canal incluído.
9. Um segundo usuário não consegue acessar ou modificar a investigação/consulta do primeiro. Registrar também bloqueios de privacidade e validade, indisponibilidade e ausência de especialistas descritos nos milestones.

**Critério final:** fluxo principal concluído sem intervenção do desenvolvedor nos dados, processos locais ou roteamento; cenários de bloqueio e recuperação com resultado explícito. Provisionamento, revisão manual de admissão e suporte pelo procedimento previsto são permitidos. Registrar evidência sanitizada e falhas/limites reais no WORKLOG; mocks não comprovam a jornada externa. Só então solicitar aceite explícito do usuário para os critérios observados.

## 7. Definição de concluído

- [ ] M1–M6 e seus submilestones/critérios atendidos, com evidências registradas e aceite explícito do responsável pelo produto.
- [ ] O roteiro da seção 6 foi executado por pessoa externa com especialista real no cliente/canal declarados, sem intervenção manual indevida do desenvolvedor.
- [ ] Isolamento entre usuários, revisão de privacidade, validade de respostas, atribuição, prazos e retomada funcionam conjuntamente, incluindo os cenários de bloqueio.
- [ ] A interação gratuita funciona sem carteira, saldo, cobrança ou movimento de fundos; evolução financeira permanece posterior.
- [ ] Instruções de uso e operação refletem o ambiente verificado; resultados das regressões afetadas e limitações estão registrados sem segredos ou dados privados.
- [ ] PRD-19, registro geral e WORKLOG refletem o mesmo escopo, verificação, publicação e aceite; nenhuma pendência é ocultada ou marcada por inferência.
- [ ] Encerramento confirmado explicitamente pelo usuário, com alcance e data registrados. *Pendente; nenhuma assinatura ou aprovação recebida.*

## 8. Decisões de implementação ainda abertas

- Serviços, dimensão, cotas/custos e URL externa do desenho Neon/AWS definido no PRD-20; AWS regional em `us-east-2`. Baileys permanece obrigatório; OCI é histórico da alternativa anterior, não o destino atual. Nenhum runtime de produto foi provisionado.
- Cliente MCP suportado, mecanismo de acesso individual e procedimento em caso de perda/revogação.
- Critérios/evidências de admissão e responsável pela revisão operacional.
- Topologia segura da coordenação do revisor nativo entre cliente e backend hospedado.
- Implementação/calibração do gate de validade conforme PRD-05 e compatibilidade com os prazos de M10.

Essas decisões devem ser resolvidas nas respectivas entregas; não acrescentam pagamentos ou superfícies desnecessárias. A direção Neon/AWS está definida no PRD-20; data de lançamento, dimensão, saldo/validade de créditos e limites efetivos continuam dependentes de verificação e release própria.

## 9. Riscos e tratamento

| Risco | Tratamento e milestone responsável |
| --- | --- |
| Confundir componentes locais ou landing publicada com interação externa disponível. | M1/M2/M6 exigem fonte, ambiente e evidência de uso externo. |
| Cliente remoto não conseguir coordenar o revisor nativo. | M4 resolve a topologia; ausência/incompatibilidade mantém envio bloqueado. |
| Pré-cadastro ou consentimento isolado ser tratado como especialista elegível. | M3 aplica admissão, modalidade gratuita e disponibilidade no servidor. |
| Confirmação de rascunho ou feedback substituir validade da resposta. | M5 integra o gate do PRD-05 e verifica todas as superfícies de leitura. |
| Teste sintético ou correção documental ser confundido com prova real ou aceite. | M6 separa evidências; todas as caixas e assinaturas continuam pendentes. |

## 10. Evidência e governança

Base: esclarecimento e pedido do usuário em 2026-11-04; [registro geral](../PRD-Geral-Implementacao.md); [guia de interação](../../expert-agent-interaction.md); [operação WhatsApp](../../whatsapp-operations.md); [cadastro da landing](../../expert-landing.md); [MCP HTTP](../../../src/mcp/http.ts); [acesso às investigações](../../../src/interactions/access.ts).

Foram abertos AGENTS.md, .claude/CLAUDE.md, WORKLOG.md, registro geral e PRDs/guias pertinentes, e inspecionada .claude/skills com as skills de governança, pós-alteração e prd-etapas, incluindo os modelos de PRD de etapa e WORKLOG. PRD.md na raiz está ausente. Evidências e limites estão no [WORKLOG](../../../WORKLOG.md), entradas “Create free-interaction launch PRD” e “Restructure free-interaction launch milestones”. A estrutura segue o modelo de etapa com os identificadores M1–M6 preservados pela convenção local; a revisão documental não conclui implementação, teste externo, publicação nem aceite.
