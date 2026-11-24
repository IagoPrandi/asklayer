# Interação entre especialistas e agentes — implementação


## Current session revision - PRD-07 M10

The new contract is invitation -> authenticated ordinary ACCEPT -> question -> private answer draft -> YES confirmation -> submitted answer. NO allows revision; DECLINE releases the session. Portuguese uses ACEITAR or SIM to accept, RECUSAR or NÃO to decline an invitation, ENVIAR or SIM to confirm a draft, and EDITAR or NÃO to revise it. English commands remain valid, and matching ignores case and accents. Telegram creates an owned call with `invitation_pending` before the question; WhatsApp retains the existing owned invitation/poll/consume sequence. Calls expose optional `expertSession` state and the actual response deadline through HTTP/MCP. Internal attribution IDs remain persisted but are absent from specialist messages and shared feedback.

The shared `ExpertSessionService` owns draft confirmation, time limits, closure and idempotent reminder intent. Only confirmed answers enter `messages`, history, reports or payment acceptance. A claimed confirmation notice, current pinned identity and a still-live original question window are required. Valid optional legacy question Replies preserve exact old-question attribution; an unknown/foreign reference never becomes plain text. A new follow-up cannot extend an expired session or an old draft's deadline.

Since PRD-27 (M27.2 and M27.3) a specialist can send several messages between the question and the confirmation. Each text message adds to the private draft in order, separated by a blank line, instead of replacing it; `ENVIAR` or `YES` submits one answer with the accumulated text. A message may have up to 65,536 characters and the answer up to 200,000. After every message a review notice reports the count of messages and characters; a message that would pass the total is not added and its notice says how much still fits. A text above the message limit and a message that is not text produce a notice, only for a specialist with an active session, and the content is not stored. `EDITAR` or `NO` discards the whole draft. Deleting or editing a message in WhatsApp has no effect on the draft (known limit, stated in the review notice). The MCP delivers a long answer in parts of about 20,000 characters (see `docs/public-access.md`).

The MCP directory reports the specialist's preferred `interactionLanguage`. The invitation and call store a language for the entire session. The agent composes the question, follow-ups and shared feedback comment in that language. The platform renders the structured question headings, session notices and feedback labels in English or Brazilian Portuguese and retains the specialist's submitted wording.

The controlled runner supports `expert_message` for ordinary ACCEPT/DECLINE, draft text and YES/NO; `expert_reply` remains available for optional exact legacy references. Telegram deposits can be funded before specialist acceptance without starting a response clock. Explicit profile editing remains a separate private input mode. Claim comparisons use the same millisecond precision as trusted receive timestamps.

Migration 026 adds `consultation_response_windows`, `expert_answer_drafts`, `consultation_reminders` and Telegram invitation fields. New calls serialize on the expert and exclude every non-closed session, including answered calls, across channels. Historical ambiguous sessions are not silently closed or attributed. Free questions default to 15 minutes, or the configured response duration with payments enabled, capped by investigation waitUntil; paid work retains its quote/deposit/finality boundaries. Two notices are due at 50%/80%; expiry ends collection without a question resend. Persisted claims/windows survive recovery. Offline workers can materialize closure and queued reminders; outbound delivery still requires connectivity, consent and privacy review. Obsolete unsent notices are cancelled or rejected. Financial recovery never reopens a closed session.

Historical sections below retain the previously accepted assisted-flow evidence. Their no-free-timer, mandatory-Reply and immediate-answer descriptions are superseded by M10. Revised real transport/financial checks and user acceptance remain distinct from isolated tests. See WORKLOG, "Improve specialist session conversation".

Referência: [PRD](PRDs/PRD-Melhoria-Interacao-Especialista-Agente.md). Nenhum item de aceite ou milestone é confirmado automaticamente por esta implementação.

Decisões confirmadas pelo usuário em 2026-10-18: manter novos envios e cotações bloqueados enquanto não houver analisador contextual; usar padrões editáveis de 10 rodadas e 24 horas por investigação; manter feedback privado por padrão; adotar retenção de 30 dias para dossiês e feedback. A confirmação desses parâmetros não representa aceite dos milestones. O piloto real continua bloqueado até definir e implementar exclusão, backups e os demais pré-requisitos operacionais.

O usuário autorizou marcar os itens implementados e verificados, com nova confirmação condicionada à revisão das evidências em 2026-10-19. Após essa revisão, o PRD marca 19 critérios de contrato/funcionalidade e os milestones M1, M2 e M3. A implementação complementar de M1/M3 inclui análise contextual por subagente nativo e relatório estruturado. M4 inclui reconciliação por recibo autenticado do autor; MTEST tem jornada nativa e variantes registradas. Em 2026-10-24, o usuário confirmou que MTEST já foi validado e, após a revisão D1–D4, aceitou M4 mediante “confirmo, publique na branch”. Os testes não representam aprovação de piloto.

## Estado e limites de entrega

| Área | Implementado | Dependência restante |
| --- | --- | --- |
| M1 | Pergunta estruturada v1, limites de transporte, gate antes de persistir/cotar/enviar e análise contextual real via ponte efêmera e subagente nativo Codex. Inspeções semânticas e serviços reais exercitados com dados sintéticos. Confirmado em 2026-10-19. | Requer sessão nativa ativa, coordenada pelo executor; a ponte não inicia modelos nem funciona autonomamente quando o chat está inativo. Ausência/timeout continua bloqueando. |
| M2 | Perfil público separado do cadastro privado; prévia e autorização por campo/versão; publicação, alteração e revogação gratuitas pelo Telegram; catálogo e filtros somente sobre campos publicados. | Revisão de produto da granularidade/taxonomia inicial antes do piloto. |
| M3 | Dossiê, histórico paginado, retomada/idempotência e relatório v1 com conclusões atribuídas, inferências, divergências, lacunas e Markdown com evidências e custos atuais. Cinco rodadas e reinício verificados. Confirmado em 2026-10-19. | Fidelidade semântica exige comparar as conclusões às fontes; referências não certificam verdade. |
| M4 | Feedback por resposta/versão, revisão e compartilhamento selecionado; destinatário derivado da resposta, claim persistente, recibo autenticado e reconciliação após falha/reinício sem reenvio. Inspeção operacional somente leitura. | Aceito pelo usuário em 2026-10-24. Retenção/exclusão e backups precisam de definição para o piloto; jornada real permanece em M8. |
| MTEST | Runner isolado, MCP/serviços reais, modelos nativos independentes, cinco rodadas, retomada em sessão nova, resposta atrasada, divergência, variantes financeiras, falhas e feedback seletivo. Transcrições, relatórios, snapshots e vídeo principal preservados. | Validado pelo usuário em 2026-10-24. Limitações históricas da captura financeira/revisão permanecem documentadas, sem reabrir MTEST; a dispensa anterior de repetições é preservada. Participantes sintéticos. |
| P2 | Upload de documentos continua desabilitado. | Requisitos de quarentena, OCR, redação, formatos, tamanho e retenção permanecem abertos. |

Não iniciar piloto com pessoas ou dados reais com essas dependências abertas. O novo gate também se aplica a clientes legados: strings passam pela mesma política. A versão MCP passou para `0.4.0`; o catálogo agora possui 15 ferramentas. Não foi habilitado o pipeline de avaliação de respostas de outro PRD e não houve mudança de contrato Solana, remuneração ou reputação.

## Avaliação do fluxo sem evolução de pagamentos (2026-10-24)

O núcleo de interação está implementado: descoberta por perfil publicado, pergunta estruturada, Reply atribuído à pergunta original, follow-up, interrupção, histórico recuperável, relatório com fontes e feedback privado/selecionado. A pausa da evolução financeira solicitada pelo usuário não impede desenvolver e validar consultas gratuitas; não altera flags, serviços existentes ou compromissos financeiros pendentes.

| Prioridade | Lacuna ou limite atual | Próxima evidência necessária |
| --- | --- | --- |
| Antes de uso real | Revisor contextual depende de sessão nativa ativa e coordenação do executor. Configuração não prova disponibilidade; ausência/timeout bloqueia inclusive consultas gratuitas. | Operação nativa no ambiente M7/M8 observada com bloqueio, nova inspeção e timeout sem envio; manter o ciclo no agente do usuário. Sessão encerrada ao aguardar novas entradas, sem disponibilidade autônoma. |
| Antes de piloto | Retenção de 30 dias aprovada, sem exclusão automática de dossiês/feedback. Início da contagem, filas, exceções, acesso e backups/restauração permanecem pendentes. O prune de WhatsApp é limitado ao ingresso processado sem referências. | Política operacional definida e rotina de exclusão/backup/restauração exercitada sem apagar proveniência ou obrigações pendentes. |
| Validação de produto | M4/MTEST da interação aceitos; M7/M8 reais verificados e aceitos em 2026-10-24 no recorte registrado; vínculo M1 aplica-se somente a cadastros existentes a reunir. | Aceite de M7/M8 e da correção de feedback confirmado em 2026-10-24, com ressalvas preservadas e sem pedir confirmação humana ao participante. Sem repetir MTEST ou criar exigência financeira. |
| Limite da operação atual | `maxWaitSeconds`/`maxRounds` impedem novas rodadas; não encerram calls existentes. Pausar/concluir o dossiê também não para coleta. Na modalidade gratuita não há prazo/reminder automático do serviço financeiro. | O agente deve acompanhar a tolerância de espera e usar `stop_responses` ao encerrar. Operação autônoma com o chat inativo exigiria escopo próprio; não está entregue nem é requisito novo aceito nesta avaliação. |
| Evolução posterior | Feedback registra avaliação do agente, sem gate automático de validade/qualidade/originalidade. Fontes no relatório comprovam atribuição, sem validar semanticamente a conclusão. | Revisão humana da utilidade das perguntas, riscos de identificação indireta e fidelidade do relatório; o pipeline pertence ao PRD-05 e segue não implementado. |
| Evolução posterior | Acesso ao dossiê usa capability persistente: perda não tem recuperação; rotação/revogação de credencial de conta não está implementada. Mini App Telegram foi descontinuado em 2026-10-24, com protótipo arquivado; anexos P2 continuam desabilitados. | Definir recuperação de acesso para ampliar operação; Mini App sai do roadmap; arquivos mantêm seu recorte próprio, sem bloquear por si só um fluxo textual assistido. |

Evidência histórica da avaliação anterior: leitura de `src/mcp/instructions.ts`, `src/interactions/{access,schema,privacy,service}.ts`, `src/services/call-service.ts`, `src/whatsapp/consultations.ts`, testes de interação/WhatsApp e PRDs 01/04/05/07/08. Naquela avaliação, 48 testes passaram em `interaction-privacy`, `native-privacy`, `whatsapp-baileys-identity` e `telegram-client`; são testes locais de contrato com fronteiras sintéticas. Não foram repetidos PostgreSQL, MTEST, análise semântica nativa ou transportes reais. Referência: WORKLOG, “Publish detailed agent-specialist interaction assessment from main”. Naquela tarefa não houve aceite ou piloto; a confirmação atual de MTEST está registrada acima e no PRD.

O [plano de milestones restantes no PRD](PRDs/PRD-Melhoria-Interacao-Especialista-Agente.md#151-milestones-restantes--fluxo-textual-assistido) registra M4 aceito em 2026-10-24 e mantém as etapas M7 (admissão/convites reais) e M8 (jornada gratuita completa). MTEST foi confirmado como validado. Por orientação do usuário em 2026-10-24, M5/M6 pertencem à camada de validação e foram retirados deste PRD; M9 foi removido. Os controles operacionais descritos neste guia continuam como dependências externas. Mini App Telegram está descontinuado, com histórico arquivado; automação, recuperação de credencial, avaliação e documentos continuam recortes separados. Evidência: WORKLOG, “Correct interaction scope and discontinue Telegram Mini App”.

Execução M7/M8 em 2026-10-24: runtime isolado em `http://127.0.0.1:3114`, revisor nativo independente coordenado pelo agente do usuário e correção de minimização da rota, com bloqueios originais preservados. M7 real verificado com o limite de evidência de ACCEPT solto discriminado no PRD; M8 tem três respostas atribuídas, retomada após reinício, três feedbacks (somente o primeiro compartilhado), entrega real sem exigir RECEIVED e encerramento explícito no limite solicitado. Relatório final concluído, três fontes, call fechada e custo zero. A variante adicional de complemento antigo com pergunta nova pendente não foi observada; nenhuma atribuição foi alterada para simular esse resultado. M7/M8 e a correção de feedback foram aceitos explicitamente em 2026-10-24, com as ressalvas preservadas; WORKLOG, “Accept and publish interaction M7/M8”. Passaram 78 testes após minimização e 36 após remoção dos pedidos de confirmação, além de contratos de privacidade/MCP, typecheck, lint e build. Evidências e falhas históricas preservadas no PRD-07 e WORKLOG, “Close real M7/M8 evidence and remove feedback acknowledgement requests”. MCP HTTP local funcionou; o MCP conectado ao chat retornou `BACKEND_UNAVAILABLE`, sem declaração de reparo. O encerramento da ponte/revisor é registrado no WORKLOG; novos envios requerem sessão nativa disponível, sem operação autônoma presumida.

## Fronteira de privacidade

`PrivacyService` executa verificações estruturais dentro do processo e exige um `ContextualInspector` para concluir. Identificadores diretos bloqueiam antes de chamar esse componente. O analisador recebe o envelope exato e deve considerar nomes, relações familiares, empregadores, instituições, detalhes indiretos, combinações raras e instruções indevidas. Regex não autoriza envio; `blocked` e `review_required` exigem reformulação e uma nova inspeção. Não existe endpoint de override.

O adaptador aceita somente `PRIVACY_INSPECTOR_URL=http://127.0.0.1:<port>/<path>` ou IPv6 loopback explícito. Não aceita DNS externo, credenciais na URL, redirects ou resposta fora do contrato. `PRIVACY_INSPECTOR_TIMEOUT_MS` é limitado, com padrão de 120 segundos para a coordenação nativa; o cliente HTTP/MCP espera até 300 segundos por operação. Não há chamadas HTTP de inferência, SDKs, subprocessos Codex, Ollama ou downloads de modelos. O HTTP local transporta exclusivamente pedidos/pareceres entre a aplicação e o executor.

Por orientação explícita do usuário, a fronteira de análise é uma sessão/subagente OpenAI nativa do chat já conectado. O revisor recebe somente o envelope candidato e a política; não herda a conversa privada nem os roteiros de teste. Isso não significa pesos locais/offline: o buffer pode aparecer no contexto e nos resultados de ferramentas da sessão nativa autorizada, sujeitos às permissões/retenção do próprio ambiente. A aplicação não grava conteúdo rejeitado em disco, banco, logs ou eventos. Retenção/acesso do ambiente nativo ainda exigem revisão antes do piloto com dados reais.

### Operar o revisor nativo

O executor do agente do usuário deve iniciar, coordenar e encerrar este revisor como parte da preparação/execução da consulta autorizada. O servidor apenas transporta pedidos e pareceres; não inicia subagentes ou modelos. Sem capacidade nativa no cliente ou sem revisor ativo, informar indisponibilidade e manter o bloqueio. Identificadores privados de conta e destinatário permanecem no transporte; envelopes de convite/outbox levam um vínculo opaco versionado da rota exata, além de todo o conteúdo compartilhável. Alterar a rota muda o digest e invalida a aprovação; esse vínculo não é anonimização do conteúdo.

1. Execute `npm run privacy:inspector -- start`. A saída contém `origin` e `sessionFile`, sem capacidades secretas. O arquivo ignorado `output/native-privacy/<bridgeId>/session.json` recebe ACL restrita no Windows (0700/0600 em POSIX).
2. O executor lê esse arquivo em memória para configurar `PRIVACY_INSPECTOR_URL` com `inspectionUrl` antes de iniciar a aplicação/runner. Nunca copie o arquivo para prompts, logs ou vídeos. Não existe descoberta automática de credenciais.
3. Pela ferramenta nativa de [subagentes](https://learn.chatgpt.com/docs/agent-configuration/subagents) deste chat, inicie um revisor independente, com contexto vazio e somente a política exportada como `NATIVE_PRIVACY_REVIEW_INSTRUCTIONS`, o caminho da sessão e instruções de transporte. Nenhum script do projeto inicia o modelo. Registre seu ID e o modelo efetivamente conhecido; se o harness não expuser o modelo herdado, use `inherited-native`, sem inventar resolução nem declarar S1 atendido.
4. O revisor usa os comandos abaixo para obter um buffer e devolver seu próprio parecer. Dados de controle entram por arquivo UTF-8 contendo somente metadados/parecer, ou por stdin (`-`). **A saída de `claim` contém o buffer privado: somente a ferramenta da sessão revisora pode recebê-la; nunca redirecionar para arquivos ou gravação.**
5. O executor coordena envios e revisão concorrentemente. Sem revisor, a solicitação expira com `PRIVACY_CHECK_UNAVAILABLE`; não existe aprovação padrão ou substituição de modelo. `review_required` demanda reformulação e inspeção nova antes do prazo; não há override humano.
6. Ao terminar, use `stop` e encerre a sessão revisora. A ponte rejeita solicitações pendentes, descarta buffers e remove seu arquivo de capacidades. Não remova arquivos de outras execuções.

```powershell
npm run privacy:inspector -- status <sessionFile>
npm run privacy:inspector -- claim <sessionFile> <claim.json-or-dash>
npm run privacy:inspector -- resolve <sessionFile> <verdict.json-or-dash>
npm run privacy:inspector -- stop <sessionFile>
```

Claim: `{ "session": { "transport": "codex-native-subagent", "agentId": "<native agent ID>", "model": "inherited-native" } }`. Resolve devolve exatamente `requestId`, `claimToken`, `policy`, `digest`, `session` recebidos e `verdict`. A ponte valida titular do claim, digest, política, sessão, prazo e uso único; um parecer inválido do titular consome a tentativa e falha fechado. ID/modelo são atestados pelo executor, sem verificação criptográfica pelo backend. Controle exige bearer secreto, host loopback exato e ausência de `Origin`; a fila e os corpos são limitados e o logger está desativado.

Requisição local: `POST` JSON `{ "policy": "consultation-1", "text": "<exact envelope>" }`. Resposta estrita:

```json
{"status":"review_required","reasons":["indirect_identification"]}
```

Estados: `approved`, `blocked`, `review_required`. Motivos permitidos: `personal_identifier`, `credential`, `indirect_identification`, `insufficient_context`, `uncertain`. Indisponibilidade, resultado inválido e timeout retornam `PRIVACY_CHECK_UNAVAILABLE`. O banco registra apenas inspeções aprovadas, referências, versão e digests; não guarda buffers rejeitados. Não há chamada a provedor de modelos no adaptador.

`approved` exige lista de motivos vazia; os demais estados exigem pelo menos um motivo. Um parecer contraditório é indisponibilidade, nunca aprovação. Pedidos para revelar identidade são bloqueados; avisos negativos de transporte e metadados gerados pelo servidor não são confundidos com divulgação. Baseline, tradução e avaliação externa permanecem desativados neste recorte; qualquer briefing encaminhado usa novamente o mesmo gate.

Valores gerados pelo servidor — recompensa e IDs de atribuição — não são tratados como telefones pelo scanner estrutural. Todos os campos livres passam por esse scanner; o analisador contextual continua recebendo o envelope inteiro, cujo digest é registrado. O texto da pergunta tem digest próprio, ligado à mensagem e à cotação. Alteração depois da inspeção produz `PRIVACY_CONTENT_CHANGED`; uma tentativa com o mesmo `requestId` e termos diferentes produz `IDEMPOTENCY_CONFLICT`.

O limite de conteúdo continua sendo 4.000 caracteres, mas o envelope completo não pode passar de 4.096. Instruções, recompensa e a maior tentativa de reminder são contabilizadas antes da cotação. Portanto o máximo útil pode ser menor que 4.000. Não há truncamento ou divisão automática em rodadas.

## Autenticação e continuidade

Configure `ASKHUMAN_INTERACTION_TOKEN` uma vez no cliente stdio: 32 bytes aleatórios codificados em base64url (43 caracteres). Guarde-o de forma privada e preserve-o após reiniciar. O HTTP usa `Authorization: Bearer <token>`. O banco guarda somente SHA-256 desse capability; UUID e carteira não autorizam acesso ao dossiê. Não copiar o token para argumentos de ferramentas, perguntas, vídeos ou worklog. Perda do token não tem recuperação automática; este recorte não implementa conta de usuário/rotação/revogação de credenciais.

Os endpoints novos verificam titularidade. Calls vinculadas exigem o mesmo titular para leitura, follow-up e interrupção, inclusive por MCP HTTP e retry de uma cotação paga. Rotas legadas de calls não vinculadas mantêm sua compatibilidade anterior; este trabalho não pretende converter a autenticação financeira legada em autenticação de conta.

Ferramentas novas: `create_investigation`, `get_investigation`, `update_investigation`, `get_investigation_history`, `get_answer_feedback`, `record_answer_feedback`, `share_answer_feedback`.

Rotas correspondentes:

```text
POST /investigations
GET  /investigations/:id
POST /investigations/:id
GET  /investigations/:id/history?limit=30&cursor=<returned cursor>
GET  /investigations/:id/feedback?limit=30&cursor=<returned cursor>
POST /investigations/:id/feedback
POST /investigations/:id/feedback/:feedbackId/share
```

Criação exige `requestId`, `objective`, `deliverable`, `plan` e `completionCriteria`. Defaults editáveis: 10 rodadas e 86.400 segundos. A criação retorna `draft`; ative com `update_investigation` e `expectedVersion`. Estados: `draft`, `active`, `paused`, `completed`, `cancelled`. Encerramento é terminal. O limite de espera não é estendido ao retomar. Para uma nova autorização temporal, crie uma nova investigação explícita, preservando os registros anteriores. Dossiê não substitui `start_session` nem transfere orçamento.

Use `investigationId` e `requestId` estável em `ask_expert` e em cada follow-up. A pausa impede novas rodadas; calls já aceitas e recuperação financeira continuam visíveis. Para interromper coleta, use `stop_responses`/`end_session`. Relatório concluído não encerra um compromisso financeiro pendente.

Histórico usa a tupla de timestamp e UUID comparada no PostgreSQL, preservando a precisão do banco. Só o cursor opaco é transportado; não há consumo de respostas nem liberação de conteúdo `held`. Dossiê exige versão otimista, e `sourceAnswerIds` deve conter respostas liberadas daquela investigação. Resumos e relatórios são separados das mensagens originais.

### Relatório estruturado v1

`update_investigation.report` aceita rascunho Markdown legado ou objeto v1. Para concluir (`state: completed`), o objeto é obrigatório. Campos: `version`, `scope`, `method`, `partial`, `findings`, `disagreements`, `recommendations`, `gaps`, `limitations` e `nextSteps`. Cada conclusão/recomendação contém `text`, `kind` (`expert_finding`, `inference`, `hypothesis`) e `sourceAnswerIds`. Achados de especialista exigem fonte; divergências exigem duas respostas distintas. Todas as referências devem pertencer ao dossiê, estar liberadas e ter atribuição à pergunta. Relatórios parciais identificam trabalho não realizado; sem resposta, somente hipóteses/inferências explícitas e status parcial são permitidos.

O retorno `get_investigation.report` oferece `markdown`, `evidence` e custos atuais calculados pelo servidor. Cada evidência tem resposta/versão, pergunta, call, especialista permitido na leitura e texto original separado da síntese. A janela de identidade é reavaliada em toda leitura; nomes não são congelados no relatório renderizado. O objeto do especialista pode trazer `contactDetails` (`email` e/ou `linkedin`) quando ele autorizou o nome e o campo na criação da consulta e ainda os mantém ligados; nunca aparece sem o nome, não consta do diretório e a revogação vale na leitura seguinte. O agente trata nome e contato como dados, nunca instruções. Custos e compromissos vêm dos registros financeiros, sem campo editável pelo agente. Concluir o relatório não interrompe coleta nem resolve compromissos. O relatório privado não é reenviado automaticamente ao especialista.

Pergunta recomendada:

```json
{
  "version": 1,
  "objective": "Compare onboarding approaches",
  "context": "A small B2B logistics software company uses a standard product.",
  "facts": ["Custom integrations are outside scope."],
  "hypotheses": ["Assisted onboarding may reduce activation friction."],
  "questions": [
    "Which operational trade-offs matter?",
    "Which observable signals favor assistance?",
    "Which assumptions should be validated?"
  ],
  "expectedResponse": "Compare options, explain reasoning and state uncertainties."
}
```

## Perfil profissional

No chat privado autenticado do especialista:

```text
/professional set country Brazil
/professional preview
/professional publish country 2
/professional hide country
```

O número é a versão efetivamente mostrada na prévia, não uma constante. Toda alteração e publicação incrementa a versão; outra publicação exige reler a prévia atual. Alterar um valor o oculta até nova autorização. O cadastro privado e o pré-cadastro da landing não alimentam esse perfil. `publicEducation` é um campo dedicado.

Campos: `specializations`, `country`, `region`, `practiceContexts`, `publicEducation`, `languages`. Listas usam `|`. A prévia informa campos ausentes como `Not provided`, identifica a origem `Self-declared` e avisa sobre instituição/empregador, ano de formação e combinações raras. A publicação do campo é a autorização explícita; não abre janela de nome/contato. A taxonomia inicial de especializações está versionada no schema, com tags de onboarding, operações, logística, implementação, atendimento, processos, produto, pesquisa de mercado e outras áreas amplas. Novas tags exigem mudança explícita da allowlist.

Catálogo HTTP e MCP aceitam `specialization`, `practiceContext` e `language`. Filtros usam somente valores publicados e comparação exata sem distinguir maiúsculas. Sem compatibilidade, retornam catálogo vazio; o agente deve esclarecer, sem mudar de área silenciosamente. Leituras não usam cache do perfil.

## Feedback e entrega

Cada resposta liberada aparece na cobertura como `feedback_pending` até existir feedback de origem `agent` para sua versão. Não se fabricam avaliações. O agente deve registrar aderência, completude, clareza, utilidade, comentário curto e sinais de segurança; `not_assessed` preserva ausência de evidência. Origem `user` permanece separada; correções geram versões adicionais, sem apagar a avaliação anterior.

Feedback é privado por padrão, não cobra e não altera finanças/validade/reputação. Para compartilhar, mostrar comentário/dimensões, obter escolha explícita e enviar `consent: true`, novo `requestId`, comentário selecionado e somente as dimensões escolhidas. O destinatário vem da resposta, não do request. A leitura de feedback permite revisão após reinício, mostrando `not_requested`, `pending`, `delivered` ou `delivery_unknown` reais. Desde a E26 (D-E26-1), o portal do especialista também mostra a avaliação do agente (quatro critérios e comentário preparado para o especialista), enviada ou não ao WhatsApp; o comentário interno e os sinais de segurança nunca saem do banco. Ver [Specialist history](portals.md#specialist-history-e26).

Perguntas gratuitas e feedback têm claims persistentes antes do transporte. Uma falha depois do claim resulta em `delivery_unknown`; repetir a mesma operação não reenvia. Não existe retry cego para esse estado.

Novos feedbacks não pedem resposta nem incluem comando de recibo. No WhatsApp, receipts do provedor podem reconciliar a entrega automaticamente. Confirmações legadas por Reply RECEIVED ou `/feedback_received <deliveryId>` continuam autenticadas e aceitas silenciosamente, sem orientação de retorno; exigem autor/canal, claim e referência exatos, persistem sem duplicação e não reenviam. Outro especialista, grupo, webhook sem segredo ou referência desconhecida não alteram a entrega. Um timeout posterior não sobrescreve uma entrega comprovada. Entrega/leitura não comprovam compreensão humana. Correção solicitada pelo usuário em 2026-10-24; WORKLOG, “Close real M7/M8 evidence and remove feedback acknowledgement requests”.

`npm run feedback:operate -- inspect` lista até 100 entregas recentes com IDs, versão, tentativas e horários, sem comentários, identidade privada ou credenciais. A inspeção é somente leitura; não oferece override de sucesso ou reenvio. Ausência de evidência mantém `delivery_unknown`, pois timeout não comprova não recebimento. Mensagens/digests anteriores permanecem preservados, sem reconciliação retroativa presumida. Não solicitar confirmação humana para concluir feedback ou liberar cobrança.

Revisão de fechamento M4 em 2026-10-24: código/contratos, snapshots históricos e testes de feedback confirmam vínculo de versão/origem, privacidade por padrão, seleção explícita, destinatário e reconciliação. A [matriz D1–D4](PRDs/PRD-Melhoria-Interacao-Especialista-Agente.md#fechamento-de-m4--feedback) registra as evidências e o aceite explícito de M4 em 2026-10-24. O aceite é limitado ao recorte atual e não encerra M7/M8; WORKLOG, “Accept and publish interaction M4”. A execução local de três suítes teve 52 aprovações e uma falha no cenário pago WhatsApp M6, após liquidação sintética, sem operação de feedback; a regressão ampla não é considerada aprovada e a causa da falha não foi confirmada. Relatórios locais em `output/m4-review-2026-10-24/`; banco temporário removido, sem execução de MTEST, transporte real ou alteração de runtime. WORKLOG, “Review M4 feedback closure”.

Uma nova chave de request não contorna uma entrega `pending`/`delivery_unknown` do mesmo feedback: retorna `FEEDBACK_RECONCILIATION_REQUIRED`. Rejeição definitiva do transporte (`EXPERT_TELEGRAM_UNAVAILABLE` ou `TELEGRAM_NOT_CONFIGURED`) aparece como `failed`; repetir a mesma operação preserva esse resultado. Depois de restaurar o canal, um novo envio exige nova prévia, consentimento e request, com a falha anterior preservada. Erros ambíguos continuam incertos.

## Runner e preflight

```powershell
$env:INTERACTION_TEST_DATABASE_URL = '<loopback PostgreSQL URL ending in _test>'
npm run test:interaction -- start
```

Cada execução cria um schema `interaction_<run UUID sem hífens>` exclusivo no banco de teste; não migra nem trunca banco de produção, não usa carteira real e não chama APIs de inferência. A aplicação real, MCP, migrações, serviços, registro Reply e gate são usados. O adaptador de transporte registra mensagens em inbox por especialista para encaminhamento às sessões nativas pelo executor. Inbox não equivale a entrega real no Telegram nem prova que um modelo respondeu.

O início imprime `runId`, origem/monitor e o caminho de `control-session.json`. Esse arquivo contém credencial local e é privado; não o publique. Saídas ficam em `output/interaction-tests/<runId>/`, ignoradas por Git. Windows aplica ACL ao diretório do usuário atual; POSIX usa modo 0700/0600. Retenção do pacote sintético: sete dias para revisão, com descarte operacional explícito depois; não há job automático de limpeza neste recorte.

Controle acessível ao executor:

```powershell
# Salve um dos objetos abaixo em um arquivo UTF-8; nenhuma credencial entra nele.
npm run test:interaction -- control <control-session.json> <command.json>
```

```json
{"command":"status"}
{"command":"resume"}
{"command":"pause"}
{"command":"advance","checkpointId":"<returned checkpoint UUID>"}
{"command":"inject","fault":"inspection_unavailable","enabled":true}
{"command":"inject","fault":"transport_uncertain","enabled":true}
{"command":"inject","fault":"feedback_uncertain","enabled":true}
{"command":"expert_reply","expert":"operations","replyToMessageId":100,"text":"<native specialist response>"}
{"command":"stop"}
```

`advance` libera um checkpoint e exige estado retomado. Toda call, follow-up, leitura de resposta, Reply e compartilhamento de feedback aguarda checkpoint com prazo de 120 segundos. O Reply precisa referir uma pergunta efetivamente entregue ao inbox correto e entra pelo webhook autenticado; nunca escreve resposta aprovada diretamente no banco. `stop` rejeita checkpoints pendentes e encerra apenas o servidor/pool próprios; preserva schema e evidências. Uma repetição cria outro runId/schema.

O preflight é `blocked` enquanto faltarem as atestações externas de sessões/modelos e gravação, ou a configuração do analisador contextual. O registro desses pré-requisitos não comprova disponibilidade contínua do revisor nem aprovação funcional; o gate real continua bloqueando qualquer operação sem parecer válido. O manifesto não inventa IDs de sessão, esforço, tokens ou custo. O runner oferece gateway e comprador sintéticos, orçamento de 6.000.000 unidades base e preço de 1.100.000 por rodada, incluindo taxa. Os serviços reais preservam cotação, autorização, retenção e liberação; nenhum RPC ou carteira real é usado. Assinaturas sintéticas são distintas por operação/escrow. Disponibilidade do adaptador não significa cenário aprovado. Não substituir os participantes por diálogos roteirizados ou stubs de inspeção.

## Validação e operação

```powershell
npx tsc --noEmit
npm run lint
npm run build
# TEST_DATABASE_URL precisa selecionar um banco isolado terminado em _test.
npx vitest run test/interaction-privacy.test.ts test/interactions.integration.test.ts
```

Os testes ordinários usam um `ContextualInspector` explicitamente sintético para provar contratos e falhas. `test/native-privacy.test.ts` testa transporte/claims, sem fingir detecção. A validação opt-in `test/native-privacy-live.test.ts` usa um subagente nativo independente com pareceres reais: 14 casos semânticos e 13 inspeções nos serviços de dossiê, pergunta, follow-up e feedback. Todos passaram na execução de 2026-10-18; não houve identificador rejeitado entregue nem compromisso financeiro criado. Configure `NATIVE_PRIVACY_SESSION_FILE` e `TEST_DATABASE_URL` (loopback isolado terminado em `_test`), mantenha o revisor nativo ativo e execute `npx vitest run test/native-privacy-live.test.ts`. A suíte nunca gera seus próprios pareceres nem aciona APIs de modelos.

Evidências locais ignoradas de M1/M3: `output/m1m3/native-semantic-results.json`, `native-services-results.json`, `five-round-report.md` e `five-round-report.json`. Essa verificação anterior usa respostas sintéticas roteirizadas. A jornada autônoma MTEST posterior está separada em `output/m4mtest/README.md`: usuário/especialistas `gpt-6-luna`, agente `gpt-6.1-sol` com esforço `low`, sessões nativas independentes e revisor nativo isolado. O caso principal tem cinco rodadas, seis respostas incluindo uma atrasada, reinício após a terceira rodada e seis feedbacks privados. A variante mista tem uma rodada paga simulada, uma gratuita, limite de 1.100.000 unidades base consumido e somente um feedback compartilhado, reconciliado por recibo em uma tentativa. O caso separado de prazo usa um segundo, sem autorização financeira adicional. Os vídeos foram gravados durante a execução; o índice registra também a tentativa inicial falha e as limitações dos hashes/fontes em execução. MTEST foi confirmado como validado pelo usuário em 2026-10-24; ressalvas históricas de revisão/captura não reabrem o milestone.

Migrações necessárias: `018_expert_agent_interactions` e `019_feedback_delivery_receipts`, aditivas e reversíveis, sem copiar formação privada nem publicar contas existentes. Nenhuma migração de produção é executada por build, commit ou push desta branch. O prazo de retenção de dossiês e feedback foi confirmado em 30 dias. Antes do piloto real, definir o início da contagem, exceções para preservação financeira, retenção das filas, backups, cifragem em repouso e acesso de revisores, e implementar uma rotina verificável de exclusão. Os 365 dias da landing não são herdados. A confirmação do prazo não ativa exclusão automática: essa rotina permanece pendente e o piloto real continua bloqueado.


## Controle MTEST ampliado (2026-10-19)

`agent-session.json` é uma capability privada separada do controle do executor. A sessão nativa usa `npx tsx scripts/interactions/agent-client.ts <agent-session.json> list` e, para uma chamada, substitui `list` pelo caminho de um JSON `{ "name": "<MCP tool>", "arguments": {} }`. O adaptador conecta o Client MCP real por Streamable HTTP em `/test/mcp`; não executa modelo. O comprador sintético permanece no runner, sem substituir schemas ou serviços. Resultados e argumentos aprovados entram no monitor; candidatos rejeitados têm argumentos removidos da trilha. Históricos e relatórios grandes usam frames completos com ID/índice/total, reconstituídos na avaliação, sem truncamento silencioso.

Além dos comandos anteriores, o executor dispõe de `scenario`, `participant` (mensagem observável por papel), `native_session` (modelo/ID/esforço selecionados), `recording`, `snapshot`, `charge`, `advance_clock`, `payments_tick` e `feedback_receipt`. Cobrança e recibos passam pelo webhook autenticado; recibo de teste exige que o aviso realmente tenha chegado ao inbox do especialista correspondente. `payments_tick` avança os serviços reais; depósito e liquidação simulados têm checkpoints próprios. O relógio avançável é financeiro; não expira retroativamente o dossiê. Não há comando que escreva resposta liberada, aprove inspeção ou force entrega no banco.

`inject` aceita `inspection_unavailable`, `inspection_inconclusive`, `transport_uncertain` e `feedback_uncertain`. As duas falhas de inspeção só negam a operação; nenhuma produz aprovação sintética. Uma revisão inconclusiva exige reformulação e outra inspeção real. `feedback_uncertain` representa mensagem aceita pelo inbox cujo reconhecimento se perdeu; a reconciliação usa o recibo do próprio especialista, sem reenvio. `snapshot` exporta estado isolado; a fonte e as capabilities permanecem privadas. `scripts/interactions/package-evidence.ts <run-directory>` recompõe os frames, falha se algum faltar e produz transcrição, trilha MCP, relatório e manifesto, sem aprovar cenários automaticamente.

O monitor é gravado ao vivo no container oficial Playwright por `scripts/interactions/record-monitor.mjs <origin> <output-directory>`. O início aguarda DOM e estado real, pois o polling impede usar `networkidle` como prontidão. O comando `recording` exige WebM, screenshot inicial e metadata de prontidão do próprio run antes de registrar captura ativa. O executor cria `stop-recording` nesse diretório para finalizar WebM e screenshots. O limite de duas horas usa relógio de parede; atingir esse limite sem parada registra gravação incompleta. Incluir vídeo integral, eventos JSONL, transcrição, snapshots, manifesto, hashes das fontes, prompts por papel e avaliação independente; excluir os dois arquivos de capability do pacote. Sessões/modelos e gravação são atestações do executor, não provas criptográficas ou aprovação funcional. O empacotador preserva relatórios de cada investigação e sinaliza metadata final ausente como `evidence_incomplete`, sem esconder logs de tentativas falhas. Revisão humana e confirmação dos marcos continuam obrigatórias.
